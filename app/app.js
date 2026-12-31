'use strict';
/*
 * app.js — LiteFlix v1.9 界面层
 * 四个页签：首页 / 发现 / 搜索 / 我的
 * 详情页与播放器是全屏 sheet；所有交互走 [data-act] 委托。
 */
(function (global) {
  const L = global.LiteFlixLibrary;
  const S = global.LiteFlixStore;
  const SET = global.LiteFlixSettings;
  const LINES = global.LiteFlixLines;
  const H = global.LiteFlixHealth;
  const REMOTE = global.LiteFlixRemote;
  const MAC = global.LiteFlixMac;
  const RESUME = global.LiteFlixResume;
  const RECOVERY = global.LiteFlixRecovery;
  const RESUME_STORE = RESUME.createPersistence(global.localStorage);
  const VOD_QUALITY = global.LiteFlixVodQuality?.create();
  global.addEventListener('pagehide', () => state.resume?.flush());
  document.addEventListener('visibilitychange', () => { if (document.hidden) state.resume?.flush(); });
  const rankedVod = (m,ctx,items) => VOD_QUALITY ? VOD_QUALITY.order(m,ctx,items) : items;

  // 有些 H.264 流的 SPS 带非零 constraint flags（例如 CCTV-7 直播的 avc1.640228），
  // 安卓 WebView 的 MediaSource 会以 NotSupportedError 拒绝这种 codec 串；
  // 同 profile/level 把约束位归零（avc1.640028）就能建 SourceBuffer 并正常解码（真机已验）。
  // hls.js 把 SPS 拼出的串原样交给 addSourceBuffer，这里只在该串不被支持时重试归零版本。
  function avc1CompatMime(mime) {
    return String(mime || '').replace(/avc1\.([0-9a-f]{2})[0-9a-f]{2}([0-9a-f]{2})/i, 'avc1.$100$2');
  }
  function installMediaSourceCodecCompat(MS) {
    if (!MS || !MS.prototype || !MS.prototype.addSourceBuffer || MS.prototype.__lfAvc1Compat) return false;
    const proto = MS.prototype;
    const origAdd = proto.addSourceBuffer;
    proto.addSourceBuffer = function (mime) {
      try { return origAdd.call(this, mime); }
      catch (e) {
        const alt = avc1CompatMime(mime);
        if (alt !== mime) return origAdd.call(this, alt);
        throw e;
      }
    };
    if (typeof MS.isTypeSupported === 'function') {
      const origIs = MS.isTypeSupported.bind(MS);
      MS.isTypeSupported = function (mime) {
        try { if (origIs(mime)) return true; } catch (e) { /* */ }
        const alt = avc1CompatMime(mime);
        return alt !== mime && origIs(alt);
      };
    }
    proto.__lfAvc1Compat = true;
    return true;
  }
  installMediaSourceCodecCompat(global.MediaSource);

  const APP_VER = (function () {
    const nb = global.LiteFlixNative;
    try { if (nb && typeof nb.appVersion === 'function') return String(nb.appVersion()); } catch (e) { /* */ }
    return '2.0.0';
  })();

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  const state = {
    tab: 'home',
    hero: 0,
    heroTimer: null,
    dvMode: 'calendar',
    year: 'soon',
    rankId: null,
    q: '',
    fType: 'all',
    fYear: 'all',
    m: null,
    season: 1,
    episode: 1,
    lineId: null,
    loaded: false,
    playTimer: null,
    skipTried: {},
    direct: null,
    directAll: [],
    directSite: null,
    directTried: {},
    ads: [],
    adSkips: 0,
    hls: null,
    dlTimer: null,
    dlId: null,
    directPending: false,
    directRequest: 0,
    verifiedSite: null,
    failedSites: new Set(),
    selecting: 0,
    directFailed: false,
    mountCleanup: null,
    resume: null,
    resumeCarry: null,
    vodRecovery:null,
    liveRecovery:null,
    liveGesture:null,
    liveUserPaused:false,
    liveCancelGesture:null,
    liveHintTimer:null,
    directTimer: null,
    online: [],
    onlineFor: '',
    liveGroup: '全部',
    liveEntry: 'all',
    liveCh: null,
    liveHls: null
  };

  // 只存在于片源里的片：临时放这里给播放器用，不进片库
  const TMP = new Map();
  function mediaByKey(key) { return L.byId(key) || TMP.get(key) || null; }

  const ICON = {
    play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-9.2A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.8C19 15.6 12 20 12 20z"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/></svg>',
    share: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M19 14v6H4V5h6"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    star: '<svg viewBox="0 0 24 24"><path d="M12 4l2.5 5.2 5.5.8-4 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4-3.9 5.5-.8z"/></svg>',
    box: '<svg viewBox="0 0 24 24"><path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/></svg>',
    mail: '<svg viewBox="0 0 24 24"><rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M4 7.5l8 5.5 8-5.5"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.1"/><path d="M19.1 14.9a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.2a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1h.2a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.5 1z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 8.2v.6"/></svg>',
    tv: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 20h8"/></svg>',
    right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 1900);
  }
  function typeName(m) { return m.type === 'movie' ? '电影' : '剧集'; }
  function countryName(c) {
    return ({ US: '美国', CN: '中国大陆', HK: '中国香港', TW: '中国台湾', JP: '日本', KR: '韩国', GB: '英国', TH: '泰国', FR: '法国', DE: '德国', IN: '印度', ES: '西班牙', IT: '意大利', CA: '加拿大', AU: '澳大利亚' })[c] || c || '';
  }


  /* 把数据交给壳子落盘（/sdcard/Android/data/<pkg>/files/export/），adb 能直接取回 */
  function nativeSave(name, obj) {
    try {
      if (window.LiteFlixNative && window.LiteFlixNative.saveText) {
        window.LiteFlixNative.saveText(name, JSON.stringify(obj));
        return true;
      }
    } catch (e) {}
    return false;
  }
  function exportFeedback() {
    const ok = nativeSave('lf-feedback.json', { at: Date.now(), feedback: S.feedback() });
    toast(ok ? '已导出到手机 export 目录' : '导出失败（需要在 APP 里用）');
    return ok;
  }

  /* ---------------- 卡片 / 轨道 ---------------- */
  function card(m, opts) {
    const o = opts || {};
    const badge = L.badge(m);
    const cls = m.date && m.date > L.today() ? 'bg p' : 'bg';
    return `<button class="card" data-act="open" data-key="${m.key}">
      <div class="art"><img src="${esc(m.poster)}" loading="lazy" decoding="async" alt=""
        onerror="LFImgFail(this)">
        ${m.rating >= 1 ? `<span class="score-b">${m.rating.toFixed(1)}</span>` : ''}
        <span class="${cls}">${esc(badge)}</span></div>
      <div class="nm">${esc(m.name)}</div>
      ${o.sub ? `<div class="sb">${esc(m.year || '')}${o.sub === true ? '' : ' · ' + esc(o.sub)}</div>` : ''}
    </button>`;
  }

  function railRow(rail, limit) {
    if (!rail || !rail.items.length) return '';
    const items = rail.items.slice(0, limit || 18);
    return `<section class="row">
      <div class="row-head"><h2>${esc(rail.title)}</h2>
        <button class="more" data-act="rail" data-id="${rail.id}">全部 ${ICON.right}</button></div>
      <div class="rail">${items.map((m) => card(m)).join('')}</div>
    </section>`;
  }

  /* ---------------- 首页 ---------------- */
  function renderHome() {
    const rails = L.rails();
    const trending = rails.find((r) => r.id === 'trending') || rails[0];
    const pool = (trending ? trending.items : L.all());
    const released = pool.filter((m) => !m.date || m.date <= L.today());
    const heroes = (released.length >= 3 ? released : pool).slice(0, 6);
    if (state.hero >= heroes.length) state.hero = 0;
    const h = heroes[state.hero];
    if (!h) return '<div class="empty">片库是空的，检查一下 catalog-data.js</div>';

    const heroHtml = `<div class="hero">
      ${heroes.map((m, i) => `<div class="hero-art ${i === state.hero ? 'on' : ''}"
        style="background-image:url('${esc(m.backdrop || m.posterBig)}')"></div>`).join('')}
      <div class="hero-body">
        <span class="hero-tag">本周热门</span>
        <h1 class="hero-title">${esc(h.name)}</h1>
        <div class="hero-meta">
          ${h.rating >= 1 ? `<span class="score">★ ${h.rating.toFixed(1)}</span>` : ''}
          <span>${esc(h.year)}</span><span>${typeName(h)}</span>
          ${h.country ? `<span>${esc(countryName(h.country))}</span>` : ''}
          <span class="chip">${esc(L.badge(h))}</span>
        </div>
        <p class="hero-desc">${esc(h.summary || '暂无简介')}</p>
        <div class="hero-actions">
          <button class="btn-main" data-act="play" data-key="${h.key}">${ICON.play} 立即播放</button>
          <button class="btn-ghost" data-act="open" data-key="${h.key}">${ICON.info} 详情</button>
        </div>
      </div></div>
      <div class="dots">${heroes.map((_, i) => `<i class="${i === state.hero ? 'on' : ''}" data-act="hero" data-i="${i}"></i>`).join('')}</div>`;

    const order = ['global-new', 'week-movie', 'week-cn', 'week-us', 'week-kr', 'week-jp', 'week-th', 'week-gb', 'week-anime', 'week-variety', 'movie-top', 'tv-top'];
    const body = order.map((id) => railRow(L.rail(id), 18)).join('');
    return `<div class="page">${heroHtml}${body}<div style="height:16px"></div></div>`;
  }

  function startHeroTimer() {
    stopHeroTimer();
    state.heroTimer = setInterval(() => {
      const rails = L.rails();
      const t = rails.find((r) => r.id === 'trending') || rails[0];
      const pool = t ? t.items : [];
      const released = pool.filter((m) => !m.date || m.date <= L.today());
      const n = Math.min(6, (released.length >= 3 ? released : pool).length);
      if (n < 2) return;
      state.hero = (state.hero + 1) % n;
      if (state.tab === 'home') render();
    }, 6000);
  }
  function stopHeroTimer() { if (state.heroTimer) clearInterval(state.heroTimer); state.heroTimer = null; }


  // 图片失败重试一次：TMDB 图床在国内会偶发单张失败，重试往往就好了
  window.LFUpdateStatus = function (m) {
    const el = document.getElementById('upMsg');
    if (el) el.textContent = m;
  };

  window.LFImgFail = function (el) {
    if (!el || !el.parentNode) return;
    if (el.dataset.retry) {
      if (el.parentNode.classList.contains('art')) el.parentNode.classList.add('ph');
      el.remove();
      return;
    }
    el.dataset.retry = '1';
    const base = el.src.split('?')[0];
    const alt = base.includes('images.tmdb.org')
      ? base.replace('images.tmdb.org', 'image.tmdb.org')
      : base.replace('image.tmdb.org', 'images.tmdb.org');
    setTimeout(() => { el.src = alt + '?r=' + Date.now(); }, 600);
  };
  /* ---------------- 发现 ---------------- */
  function renderDiscover() {
    const segs = `<div class="segs">
      ${[['calendar', '上映表'], ['rank', '排行榜'], ['topic', '专题']].map(([k, t]) =>
        `<button data-act="dvmode" data-v="${k}" class="${state.dvMode === k ? 'on' : ''}">${t}</button>`).join('')}
    </div>`;
    let body = '';
    if (state.dvMode === 'calendar') body = calendarBody();
    else if (state.dvMode === 'rank') body = rankBody();
    else body = topicBody();
    return `<div class="page">${segs}${body}</div>`;
  }

  function calendarBody() {
    const ys = L.years();
    const years = `<div class="years">
      <button class="yr ${state.year === 'soon' ? 'on' : ''}" data-act="year" data-y="soon">即将上映</button>
      ${ys.years.map((y) => `<button class="yr ${state.year === y ? 'on' : ''}" data-act="year" data-y="${y}">${y}</button>`).join('')}
    </div>`;
    const months = L.calendar(state.year);
    if (!months.length) return years + '<div class="empty">这一年还没有片源</div>';
    const tl = `<div class="tl">${months.map((mo) => `
      <div class="month"><span class="pill">${mo.label}</span></div>
      ${mo.days.map((d) => `<div class="day">
        <div class="day-head"><b>${esc(d.label)}</b><span>[${d.items.length}部]</span></div>
        <div class="grid3">${d.items.slice(0, 30).map((m) => card(m)).join('')}</div>
      </div>`).join('')}`).join('')}</div>`;
    return years + tl;
  }

  function rankBody() {
    const list = L.rankings();
    if (!list.length) return '<div class="empty">没有排行榜数据</div>';
    const cur = list.find((r) => r.id === state.rankId) || list[0];
    const chips = `<div class="segs">${list.map((r) =>
      `<button data-act="rank" data-id="${r.id}" class="${r.id === cur.id ? 'on' : ''}">${esc(r.title)}</button>`).join('')}</div>`;
    const rows = `<div class="rank-list">${cur.items.map((m, i) => `
      <button class="rank" data-act="open" data-key="${m.key}">
        <div class="n">${i + 1}</div>
        <img src="${esc(m.poster)}" loading="lazy" alt="" onerror="LFImgFail(this)">
        <div class="info"><b>${esc(m.name)}</b><span>${esc(m.year)} · ${typeName(m)}${m.country ? ' · ' + esc(countryName(m.country)) : ''}</span></div>
        ${m.rating >= 1 ? `<div class="rate">${m.rating.toFixed(1)}</div>` : ''}
      </button>`).join('')}</div>`;
    return chips + rows;
  }

  function topicBody() {
    const rails = L.rails().filter((r) => r.id !== 'trending');
    const cards = rails.slice(0, 12).map((r) => {
      const cover = r.items[0];
      const art = cover ? (cover.backdropSmall || cover.poster || '') : '';
      return `<button class="card" data-act="rail" data-id="${r.id}">
        <div class="art"><img src="${esc(art)}" loading="lazy" alt=""
          onerror="LFImgFail(this)">
          <span class="bg">${r.items.length} 部</span></div>
        <div class="nm">${esc(r.title)}</div>
      </button>`;
    }).join('');
    return `<div class="grid4" style="padding:16px">${cards}</div>`;
  }

  /* ---------------- 搜索 ---------------- */
  const HOT = ['沙丘', '复仇者联盟', '疯狂动物城', '唐人街探案', '海贼王', '甄嬛传', '三体', '鱿鱼游戏'];

  /* 片库没有的片，联网去 7 家片源里搜：结果只刷新小块，不重绘整页（否则输入框会失焦） */
  let onlineTimer = null;

  function onlineBoxHtml() {
    const q = state.q.trim();
    if (q.length < 2) return '';
    if (state.onlineFor !== q) {
      return `<div class="ol-wrap"><div class="ol-head">在线片源<span>查 ${MAC.SITES.length} 家</span></div>
        <div class="ol-tip">片库没有的片子也会在这里找到…</div></div>`;
    }
    const list = state.online || [];
    if (!list.length) {
      return `<div class="ol-wrap"><div class="ol-tip">${MAC.SITES.length} 家片源里也没有「${esc(q)}」，换个关键词试试</div></div>`;
    }
    return `<div class="ol-wrap"><div class="ol-head">在线片源<span>${list.length} 条</span></div>
      <div class="ol-tip">片库里没有的片，在这里点开直接播</div>
      <div class="rows">${list.slice(0, 15).map((h, i) => `
        <button class="li" data-act="online" data-i="${i}">
          ${h.pic ? `<img src="${esc(h.pic)}" loading="lazy" alt="">` : '<div class="li-ph"></div>'}
          <div class="inf"><b>${esc(h.name)}</b><span>${esc(h.year || '')}${h.year ? ' · ' : ''}${esc(h.also.join(' / '))}${h.episodes > 1 ? ' · ' + h.episodes + ' 集' : ''}</span></div>
          <span class="x">${ICON.play}</span></button>`).join('')}</div></div>`;
  }

  function scheduleOnline() {
    clearTimeout(onlineTimer);
    const q = state.q.trim();
    if (q.length < 2) { state.online = []; state.onlineFor = ''; return; }
    if (state.onlineFor === q) return;
    onlineTimer = setTimeout(async () => {
      let hits = [];
      try { hits = await MAC.searchSites(q); } catch (e) { hits = []; }
      if (state.tab !== 'search' || state.q.trim() !== q) return;
      state.online = hits;
      state.onlineFor = q;
      const box = $('#onlineBox');
      if (box) box.innerHTML = onlineBoxHtml();
    }, 600);
  }

  // 点在线片：造一个临时片对象，走同一套播放器（直连片源 + 选集）
  function openOnline(i) {
    const h = (state.online || [])[i];
    if (!h) return;
    const key = h.key;
    TMP.set(key, {
      key,
      name: h.name,
      year: h.year,
      type: h.type,
      poster: h.pic || '',
      backdrop: h.pic || '',
      rating: 0,
      date: '',
      online: true,
      seasons: [h.episodes || 1]
    });
    state.season = 1;
    state.episode = 1;
    openPlayer(key);
  }

  function renderSearch() {
    const results = state.q ? L.search(state.q, 120) : [];
    const filtered = L.filter(results, { type: state.fType, year: state.fYear });
    const head = `<div class="searchwrap"><div class="searchbox">
      ${ICON.search}<input id="q" type="search" inputmode="search" placeholder="搜片名、剧名" value="${esc(state.q)}">
      ${state.q ? '<button data-act="clearq">清空</button>' : ''}
    </div></div>`;

    if (!state.q) {
      const fav = S.favorites().slice(0, 6).map((x) => L.byId(x.key)).filter(Boolean);
      return `<div class="page">${head}
        <div class="hot"><h3>热门搜索</h3><div class="chips">
          ${HOT.map((w) => `<button data-act="hot" data-w="${esc(w)}">${esc(w)}</button>`).join('')}
        </div></div>
        ${fav.length ? `<section class="row"><div class="row-head"><h2>我的收藏</h2>
          <button class="more" data-act="panel" data-p="fav">全部 ${ICON.right}</button></div>
          <div class="rail">${fav.map((m) => card(m)).join('')}</div></section>` : ''}
      </div>`;
    }

    const filters = `<div class="filters">
      ${[['all', '全部'], ['movie', '电影'], ['tv', '剧集']].map(([v, t]) =>
        `<button class="f ${state.fType === v ? 'on' : ''}" data-act="ftype" data-v="${v}">${t}</button>`).join('')}
      <button class="f ${state.fYear === 'all' ? 'on' : ''}" data-act="fyear" data-v="all">全部年份</button>
      ${['2026', '2025', '2024', '2023', '2022'].map((y) =>
        `<button class="f ${state.fYear === y ? 'on' : ''}" data-act="fyear" data-v="${y}">${y}</button>`).join('')}
    </div>`;
    const body = filtered.length
      ? `<div class="shead"><b>${filtered.length}</b> 个结果</div><div class="grid3" style="padding:0 16px 24px">${filtered.slice(0, 90).map((m) => card(m)).join('')}</div>`
      : `<div class="empty">本地片库没有「${esc(state.q)}」<br>正在片源里找，稍等一两秒</div>`;
    scheduleOnline();
    return `<div class="page">${head}${filters}${body}<div id="onlineBox">${onlineBoxHtml()}</div></div>`;
  }

  /* ---------------- 我的 ---------------- */
  function renderMe() {
    const p = S.profile();
    const fav = S.favorites().length;
    const hist = S.history().length;
    const dl = S.downloads().length;
    const v = REMOTE.installed().version;
    return `<div class="page">
      <button class="pcard" data-act="account">
        <div class="pavatar">${esc(p.emoji || '🍿')}</div>
        <div class="pinfo">
          <b>${p.name ? esc(p.name) : '点这里登录'}</b>
          <span>${p.name ? '本机账号 · 收藏和记录只存在这台手机' : '设个昵称就算登录，收藏/历史/求片都会记在名下'}</span>
        </div>
        <div class="tb-btn" aria-hidden="true">${ICON.right}</div>
      </button>
      <div class="pstats">
        <div><b>${fav}</b><span>收藏</span></div>
        <div><b>${hist}</b><span>观看</span></div>
        <div><b>${dl}</b><span>缓存</span></div>
        <div><b>${L.all().length}</b><span>片库</span></div>
      </div>
      <div class="pquick">
        <button data-act="panel" data-p="fav">${ICON.star}我的收藏</button>
        <button data-act="panel" data-p="hist">${ICON.clock}观看历史</button>
        <button data-act="panel" data-p="dl">${ICON.box}下载缓存</button>
        <button data-act="panel" data-p="fb">${ICON.mail}反馈求片</button>
      </div>
      <div class="plist">
        <button data-act="update"><span>${ICON.info}</span>片库更新<span class="val">${esc(v)} ${ICON.right}</span></button>
        <button data-act="appversion"><span>${ICON.tv}</span>APP 版本<span class="val">${esc(APP_VER)} · 检查更新 ${ICON.right}</span></button>
        <button data-act="panel" data-p="set"><span>${ICON.gear}</span>播放与网络设置<span class="val">${ICON.right}</span></button>
        <button data-act="about"><span>${ICON.info}</span>关于 LiteFlix<span class="val">${ICON.right}</span></button>
      </div>
      <div style="padding:16px">
        <button class="btn-ghost" style="width:100%;justify-content:center" data-act="wipe">清除本机数据</button>
        <div class="hint">清除会删除收藏、观看历史、缓存片单和求片记录。片库和设置不受影响。</div>
      </div>
    </div>`;
  }

  /* ---------------- 主渲染 ---------------- */
  let liveDirectoryMarkup = '';
  function render() {
    const view = $('#view');
    stopHeroTimer();
    if (!L.available()) {
      view.innerHTML = '<div class="empty">片库没有加载成功<br>catalog-data.js 可能缺失</div>';
      return;
    }
    if (state.tab === 'home') { view.innerHTML = renderHome(); startHeroTimer(); }
    else if (state.tab === 'discover') view.innerHTML = renderDiscover();
    else if (state.tab === 'search') view.innerHTML = renderSearch();
    else if (state.tab === 'live') { view.innerHTML = (liveDirectoryMarkup = renderLive()); syncLiveRefreshStatus(); }
    else view.innerHTML = renderMe();
    $$('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
    window.scrollTo(0, 0);
    view.scrollTop = 0;
  }

  // 片源清单变了（mac-source 广播），提示一句
  let srcToastDone = false;
  document.addEventListener('lf-sources', (e) => {
    if (srcToastDone) return;
    srcToastDone = true;
    const d = (e && e.detail) || {};
    toast('片源清单已更新：' + (d.n || '?') + ' 个站');
  });

  function goTab(tab) {
    if (state.tab === tab) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if ($('#player')?.classList.contains('open')) closePlayer();
    if ($('#liveplay')?.classList.contains('open')) closeLive();
    state.tab = tab;
    render();
    if (tab === 'live') refreshLiveDirectory(false);
  }

  /* ---------------- 详情 ---------------- */
  function openDetail(key, opts) {
    const m = L.byId(key);
    if (!m) return;
    state.m = m;
    state.season = (opts && opts.season) || 1;
    state.episode = (opts && opts.episode) || 1;
    state.loaded = false;

    const fav = S.isFavorite(m.key);
    const dl = S.isDownload(m.key);
    const eps = m.seasons.length ? m.seasons[state.season - 1] || 0 : 0;
    const ctx = { season: state.season, episode: state.episode };
    const lines = LINES.order().filter((l) => LINES.urlFor(l, m, ctx));

    const linesHtml = lines.map((l) => {
      const st = webDot(H.get(l));
      return `<button class="line" data-act="play" data-key="${m.key}" data-line="${l.id}">
        <b>${esc(shortLine(l.label))}</b>
        <div class="sub"><span class="q">${m.type === 'movie' ? '正片' : '第' + state.episode + '集'}</span>
        <span class="h ${st}"></span></div>
      </button>`;
    }).join('');

    const seasonsHtml = m.seasons.length > 1
      ? `<div class="seasons">${m.seasons.map((n, i) =>
          `<button data-act="season" data-i="${i + 1}" class="${state.season === i + 1 ? 'on' : ''}">第${i + 1}季 (${n})</button>`).join('')}</div>`
      : '';
    const epHtml = m.type === 'tv'
      ? `<div class="eps">${(eps ? Array.from({ length: Math.min(eps, 60) }, (_, i) => i + 1) : [1]).map((n) =>
          `<button class="ep ${n === state.episode ? 'on' : ''}" data-act="ep" data-n="${n}">第${n}集</button>`).join('')}</div>`
      : `<div class="eps"><button class="ep on" data-act="ep" data-n="1">正片</button></div>`;

    const recs = L.related(m, 12);

    $('#detail').innerHTML = `
      <div class="d-hero"><div class="bg" style="background-image:url('${esc(m.backdrop)}')"></div>
        <div class="bar"><button class="icon-back" data-act="closeDetail">${ICON.back}</button>
          <div style="flex:1"></div></div>
      </div>
      <div class="d-title"><h1>${esc(m.name)}</h1>
        <div class="d-meta">
          ${m.rating >= 1 ? `<span class="sc">★ ${m.rating.toFixed(1)}</span>` : ''}
          <span>${esc(m.year)}</span><span>${typeName(m)}</span>
          ${m.country ? `<span>${esc(countryName(m.country))}</span>` : ''}
          <span class="tg">${esc(L.badge(m))}</span>
        </div></div>
      <p class="d-desc fold" id="ddesc">${esc(m.summary || '暂无简介')}</p>
      <button class="d-fold" data-act="fold">展开简介</button>
      <div class="d-acts">
        ${m.date && m.date > L.today()
          ? `<button class="btn-main" data-act="fav" data-key="${m.key}">${ICON.star} ${m.date} 上映 · 先收藏</button>`
          : `<button class="btn-main" data-act="play" data-key="${m.key}">${ICON.play} 立即播放</button>`}
        <button class="ic ${fav ? 'on' : ''}" data-act="fav" data-key="${m.key}">${ICON.heart}${fav ? '已收藏' : '收藏'}</button>
        <button class="ic ${dl ? 'on' : ''}" data-act="dl" data-key="${m.key}">${ICON.down}${dl ? '已缓存' : '缓存'}</button>
      </div>
      <div class="sec-h"><h3>网页线路</h3><span class="r">${lines.length} 条可尝试</span></div>
      <div class="lines" id="dlines">${linesHtml}</div>
      <div class="sec-h"><h3>选集</h3><span class="r">${m.type === 'tv' ? (eps ? '共 ' + eps + ' 集' : '线路自带集数') : '正片'}</span></div>
      ${seasonsHtml}<div id="deps">${epHtml}</div>
      <div class="sec-h"><h3>相关推荐</h3></div>
      <div class="rail" style="padding-bottom:22px">${recs.map((x) => card(x)).join('')}</div>`;
    $('#detail').classList.add('open');
    $('#detail').scrollTop = 0;

    // 后台探测线路，回来更新小圆点
    const detailLines = $('#dlines');
    H.probeAll(lines, m, ctx).then((res) => {
      if ($('#dlines') !== detailLines) return;
      $$('#dlines .line').forEach((btn) => {
        const id = btn.dataset.line;
        const dot = $('.h', btn);
        if (dot && res[id]) dot.className = 'h ' + webDot(res[id]);
      });
    }).catch(() => {});
  }

  // 线路名去噪：保留品牌，去掉说明性后缀；VidSrc 有两个版本，用 VIP 区分
  function shortLine(label) {
    return String(label)
      .replace(/\s*TO\s+VIP/i, ' VIP')
      .replace(/\s*(多语言|Live|Pro|\(IMDb\))/g, '')
      .replace(/\s+/g, ' ')
      .trim() || label;
  }

  function closeDetail() {
    $('#detail').classList.remove('open');
    $('#detail').innerHTML = '';
    if ($('#player')?.classList.contains('open')) closePlayer();
    else state.m = null;
  }

  /* ---------------- 播放器 ---------------- */
  // App 自有 video 使用明确的暗底，避免依赖浏览器或 WebView 的默认视频海报。
  const PLAYER_POSTER = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 9'%3E%3Cpath fill='%230b0b10' d='M0 0h16v9H0z'/%3E%3C/svg%3E";

  function setPlayerWaiting(text) {
    const box = $('#pWait');
    if (!box) return;
    box.hidden = !text;
    $('.p-wait-text', box).textContent = text || '';
  }

  function openPlayer(key, lineId, opts) {
    state.resume?.flush();
    const m = mediaByKey(key);
    if (!m) return;
    if (m.date && m.date > L.today()) {
      toast('《' + m.name + '》' + m.date + ' 上映，还没有片源');
      return;
    }
    // 换了另一部片就忘了上次选的那家，否则又要先去问它一遍，白等 9 秒
    if (!state.m || state.m.key !== m.key) state.directSite = null;
    state.m = m;
    if (opts && opts.season) state.season = opts.season;
    if (opts && opts.episode) state.episode = opts.episode;
    state.loaded = false;
    state.skipTried = {};
    state.ads = [];
    state.adSkips = 0;
    const ctx = { season: state.season, episode: state.episode };
    const lines = LINES.order().filter((l) => LINES.urlFor(l, m, ctx));
    let line = lines.find((l) => l.id === lineId);
    if (!line) line = H.firstUsable(lines, m, ctx) || lines[0];
    // 只在片源里搜到的片没有网页线路，lines 为空是正常的
    const hasWeb = lines.length > 0;
    state.lineId = line ? line.id : null;

    stopVodRecovery();
    claimDirect();
    destroyDirect();  // before replacing DOM; removes the old listener/timer owners
    state.resumeCarry = null;
    $('#player').innerHTML = `
      <div class="p-head">
        <button class="icon-back" data-act="closePlayer">${ICON.back}</button>
        <div class="ttl">${esc(m.name)}<div class="sub" id="pSub">${typeName(m)} · ${m.year}${m.type === 'tv' ? ' · 第' + state.season + '季第' + state.episode + '集' : ''}</div></div>
        <button class="tb-btn" data-act="reload" aria-label="重载"><svg viewBox="0 0 24 24" style="width:18px;height:18px;stroke:#fff;fill:none;stroke-width:2"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v6h-6"/></svg></button>
      </div>
      <div class="p-frame" id="pStage"><iframe id="pframe" title="网页播放器" class="hide" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="origin"></iframe>
        <div class="p-wait" id="pWait" role="status" hidden><span class="p-wait-mark" aria-hidden="true"></span><span class="p-wait-text"></span></div></div>
      <div class="dp-q hide" id="pQ"></div>
      <div class="p-status" id="pStatus"><span class="dot"></span><span id="pMsg">正在准备播放…</span>
        <button class="act" data-act="${hasWeb ? 'nextline' : 'closePlayer'}">${hasWeb ? '换线路' : '返回'}</button></div>
      <div class="p-body">
        <div class="sec-h"><h3>直连片源</h3><span class="r">直连 · 双击暂停/播放</span></div>
        <div class="lines" id="psrc">${MAC.SITES.map((s) => `<button class="line" data-act="src" data-id="${s.id}">
          <b>${esc(s.name)}</b><div class="sub"><span class="h unknown"></span><span class="q">待解析</span></div></button>`).join('')}</div>
        ${hasWeb ? `<div class="sec-h"><h3>网页线路</h3><span class="r">网页线路 · 由网页控制</span></div>
        <div class="lines" id="plines">${lines.map((l) => {
          const st = webDot(H.get(l));
          return `<button class="line ${l.id === line.id ? 'on' : ''}" data-act="line" data-id="${l.id}">
            <b>${esc(shortLine(l.label))}</b><div class="sub"><span class="h ${st}"></span>
            <span class="q">${m.type === 'movie' ? '正片' : '第' + state.episode + '集'}</span></div></button>`;
        }).join('')}</div>` : ''}
        <div class="sec-h"><h3>选集</h3><span class="r">${m.type === 'tv' ? '换集后自动重播' : '正片'}</span></div>
        <div id="peps">${epRow(m)}</div>
        <div class="p-empty">直连片源出画且进度前进后才亮绿灯。${hasWeb ? '冷门片会自动退到网页线路。' : ''}</div>
      </div>`;
    $('#player').classList.add('open');
    syncLiveBars();
    // 进来先把上一部片的播放器和状态清干净，否则 startDirect 会以为已经挂好了而直接返回
    destroyDirect();
    state.direct = null;
    state.directTried = {};
    state.failedSites.clear();
    state.directAll = [];
    if (line && (lineId || (opts && opts.src === 'web'))) loadLine(m, line);
    else startDirect(m, ctx, lines);

    if (hasWeb) {
      const playerLines = $('#plines');
      H.probeAll(lines, m, ctx).then((res) => {
        if ($('#plines') !== playerLines) return;
        $$('#plines .line').forEach((btn) => {
          const dot = $('.h', btn);
          if (dot && res[btn.dataset.id]) dot.className = 'h ' + webDot(res[btn.dataset.id]);
        });
      }).catch(() => {});
    }
    // 在线片不在片库里，写进历史也点不回来，所以不记
    if (L.byId(m.key)) S.addHistory(m.key, { season: state.season, episode: state.episode, line: line ? line.id : null });
  }

  function epRow(m) {
    if (m.type !== 'tv') return '<div class="eps"><button class="ep on" data-act="pep" data-n="1">正片</button></div>';
    const n = m.seasons.length ? m.seasons[state.season - 1] || 0 : 0;
    const list = n ? Array.from({ length: Math.min(n, 60) }, (_, i) => i + 1) : [1];
    return `<div class="seasons" style="padding:0 16px 8px"><span class="r" style="color:#6a6a76;font-size:11.5px">第 ${state.season} 季</span></div>
      <div class="eps">${list.map((x) => `<button class="ep ${x === state.episode ? 'on' : ''}" data-act="pep" data-n="${x}">第${x}集</button>`).join('')}</div>`;
  }

  /* ---------------- 直连播放（苹果CMS m3u8 + hls.js） ---------------- */
  function setStatus(kind, text, actLabel, actName) {
    const st = $('#pStatus');
    const msg = $('#pMsg');
    if (!st || !msg) return;
    if (kind === 'fail') {
      setPlayerWaiting('');
      $$('.dp-kick').forEach((b) => b.remove());
    }
    st.className = 'p-status' + (kind === 'ok' ? ' ok' : kind === 'fail' ? ' fail' : '');
    msg.textContent = text;
    const act = $('.act', st);
    if (act) { act.textContent = actLabel || '换线路'; act.dataset.act = actName || 'nextline'; }
  }

  function claimDirect() {
    clearTimeout(state.directTimer);
    state.directPending = false;
    state.selecting = 0;
    return ++state.directRequest;
  }

  function ownsDirect(request, m, ctx) {
    return request === state.directRequest && state.m === m && state.season === ctx.season &&
      state.episode === ctx.episode && $('#player').classList.contains('open');
  }

  function lastDirectPoint(m, ctx) {
    const point = state.resume?.checkpoint() || state.resumeCarry;
    return point?.identity.scope === RESUME.scope(m, ctx) ? point : null;
  }

  function destroyDirect() {
    state.resume?.flush();
    if (state.mountCleanup) state.mountCleanup();
    state.mountCleanup = null;
    state.resume = null;
    state.verifiedSite = null;
    state.directFailed = false;
    if (state.hls) { try { state.hls.destroy(); } catch (e) { /* */ } state.hls = null; }
    const v = $('#pVideo');
    if (v) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { /* */ } v.remove(); }
    const wrap = $('#pWrap');
    if (wrap) wrap.remove();
    $$('.dp-kick').forEach((b) => b.remove());
  }

  function hideFrame() {
    const f = $('#pframe');
    if (!f) return;
    f.onload = f.onerror = null;
    f.src = 'about:blank';
    f.classList.add('hide');
  }

  function showFrame() {
    const f = $('#pframe');
    if (f) f.classList.remove('hide');
  }

  function webDot(status) {
    return status === 'fail' || status === 'missing' ? status : 'unknown';
  }

  function chipState(siteId) {
    if (state.failedSites.has(siteId)) return 'fail';
    if (state.direct && state.direct.site.id === siteId && state.verifiedSite === siteId) return 'ok';
    if ((state.directAll || []).some((r) => r.site.id === siteId)) return 'unknown';
    if (state.directTried[siteId]) return 'missing';
    return 'unknown';
  }

  function vodChipLabel(siteId, hit, currentId) {
    if (state.failedSites.has(siteId)) return '播放失败';
    if (currentId === siteId && state.verifiedSite === siteId) return '已确认播放';
    if (hit) return currentId === siteId ? '待确认播放' : '匹配待播';
    return state.directTried[siteId] ? '无匹配' : '待解析';
  }

  function restoreSourceFocus(box, focused) {
    if (!focused) return;
    const next = Array.from(box.querySelectorAll('button[data-act]')).find(
      button => button.dataset.act === focused.act && button.dataset.id === focused.id);
    next?.focus({preventScroll:true});
  }

  function renderSrcChips() {
    const box = $('#psrc');
    if (!box) return;
    const active = document.activeElement;
    const focused = active && box.contains?.(active) && active.dataset ? {act:active.dataset.act,id:active.dataset.id} : null;
    const cur = state.direct ? state.direct.site.id : null;
    box.innerHTML = MAC.SITES.map((s) => {
      const hit = (state.directAll || []).find((r) => r.site.id === s.id);
      const status = vodChipLabel(s.id, hit, cur);
      const detail = hit?.label ? ' · ' + String(hit.label).slice(0, 12) : '';
      return `<button class="line ${s.id === cur ? 'on' : ''}" data-act="src" data-id="${esc(s.id)}" aria-label="${esc(s.name + '，' + status + detail)}">
        <b>${esc(s.name)}</b><div class="sub"><span class="h ${chipState(s.id)}" aria-hidden="true"></span>
        <span class="q">${status}</span></div></button>`;
    }).join('') + `<button class="line" data-act="webfirst"><b>网页线路</b>
      <div class="sub"><span class="h unknown" aria-hidden="true"></span><span class="q">网页播放</span></div></button>`;
    restoreSourceFocus(box,focused);
  }

  async function startDirect(m, ctx, lines) {
    const request = claimDirect();
    const point = lastDirectPoint(m, ctx);
    stopVodRecovery();
    state.directPending = true;
    renderSrcChips();
    const web = lines && lines.length;
    setPlayerWaiting('正在连接片源');
    setStatus('', '正在解析直连片源（' + MAC.SITES.map((s) => s.name).join(' / ') + '）…',
      web ? '改用网页线路' : '关闭', web ? 'webfirst' : 'closePlayer');
    clearTimeout(state.directTimer);
    // 构建初始直连前只提示，不在后台打开网页播放器。
    state.directTimer = setTimeout(() => {
      if (!ownsDirect(request, m, ctx) || !state.directPending || state.direct || state.loaded) return;
      setStatus('', '直连还在解析，可继续等待或手动选网页线路', web ? '选网页线路' : '关闭', web ? 'webfirst' : 'closePlayer');
    }, 3000);
    try {
      let res = null;
      const preferred = VOD_QUALITY ? VOD_QUALITY.preferred(m,ctx) : state.directSite;
      if (preferred) res = await MAC.resolveOn(preferred, m, ctx).catch(() => null);
      if (!ownsDirect(request, m, ctx)) return;
      if (!res) {
        const all = await MAC.resolve(m, ctx);
        if (!ownsDirect(request, m, ctx)) return;
        if (all) { state.directAll = rankedVod(m,ctx,all.all); res = state.directAll[0] || all.primary; }
      }
      state.directPending = false;
      clearTimeout(state.directTimer);
      if (!res) throw new Error('no direct source');
      if (state.m !== m || state.episode !== ctx.episode) return;
      if (!(state.directAll || []).some((r) => r.site.id === res.site.id)) state.directAll.push(res);
      if (state.direct) return;
      renderSrcChips();
      mountDirect(m, res, ctx, point);
    } catch (e) {
      if (!ownsDirect(request, m, ctx)) return;
      state.directPending = false;
      clearTimeout(state.directTimer);
      MAC.SITES.forEach((s) => { state.directTried[s.id] = true; });
      state.direct = null;
      renderSrcChips();
      if (!state.loaded) {
        const line = H.firstUsable(lines, m, ctx) || (lines || [])[0];
        if (line) { setPlayerWaiting(''); setStatus('fail', '直连没匹配到，可手动选网页线路', '选网页线路', 'webfirst'); }
        else noVodLine(m, ctx);
      }
    }
  }

  // 采集站的贴片广告是这样塞进来的：正片分片中间插一段 5–60 秒、两侧各有
  // #EXT-X-DISCONTINUITY 的内容（实测《狂飙》非凡源：5:56 和 28:17 各一段 20 秒左右）。
  // hls 解析后每个分片都带 cc（连续计数），cc 一变就是 discontinuity，
  // 所以按 cc 分组、只看「不长不短」的组，比按路径/域名猜准得多。
  function adWindows(details) {
    const frags = (details && details.fragments) || [];
    if (frags.length < 8) return [];
    const groups = [];
    frags.forEach((f) => {
      const cc = typeof f.cc === 'number' ? f.cc : 0;
      if (!groups.length || groups[groups.length - 1].cc !== cc) {
        groups.push({ cc: cc, start: f.start, dur: 0 });
      }
      groups[groups.length - 1].dur += Number(f.duration) || 0;
    });
    if (groups.length < 2) return [];
    const total = groups.reduce((a, g) => a + g.dur, 0);
    if (total < 300) return [];
    const ads = [];
    groups.forEach((g, i) => {
      if (g.dur < 5 || g.dur > 60) return;
      // 中间的短段必判；第一段只有当后面还有很长的正片时才判（前置广告）
      if (i === 0 && groups[1] && groups[1].dur < 240) return;
      ads.push({ start: g.start, end: g.start + g.dur });
    });
    return ads;
  }

  function buildQuality(m, res, ctx) {
    const box = $('#pQ');
    if (!box) return;
    const hls = state.hls;
    const levels = hls && hls.levels ? hls.levels : [];
    if (levels.length < 2) { box.classList.add('hide'); return; }
    box.classList.remove('hide');
    box.innerHTML = `<button data-act="q" data-l="-1" class="on">自动</button>` +
      levels.map((lv, i) => `<button data-act="q" data-l="${i}">${lv.height ? lv.height + 'P' : Math.round(lv.bitrate / 1000) + 'k'}</button>`).join('');
    state.qLevels = levels.length;
  }

  const ICO_PAUSE = '<svg viewBox="0 0 24 24"><path d="M8 5h3.2v14H8zM13 5h3.2v14H13z"/></svg>';
  const ICO_FULL = '<svg viewBox="0 0 24 24" fill="none" stroke-width="2.1"><path d="M4 9.5V4h5.5M20 14.5V20h-5.5M20 9.5V4h-5.5M4 14.5V20h5.5"/></svg>';

  const fmtT = (x) => {
    const t = Math.max(0, Math.floor(Number(x) || 0));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const ss = String(t % 60).padStart(2, '0');
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + ss;
  };

  // 全屏 = 让壳子锁横屏；再点一下回竖屏
  function toggleLandscape() {
    const land = window.innerWidth > window.innerHeight;
    const n = window.LiteFlixNative;
    if (!n || !n.setOrientation) return;
    try {
      n.setOrientation(land ? 'portrait' : 'landscape');
      state.forcedLand = !land;
    } catch (e) { /* */ }
  }


  /* ---------------- 画面比例 ---------------- */
  const RATIOS = [['contain', '自适应'], ['cover', '铺满'], ['fill', '拉伸'], ['16x9', '16:9'], ['4x3', '4:3']];
  const K_RATIO = 'liteflix-ratio';
  function getRatio() { try { return localStorage.getItem(K_RATIO) || 'contain'; } catch (e) { return 'contain'; } }
  function applyRatio(v) {
    if (!v) return;
    v.classList.remove('ratio-contain', 'ratio-cover', 'ratio-fill', 'ratio-16x9', 'ratio-4x3');
    v.classList.add('ratio-' + getRatio());
  }
  function setRatio(v, m) {
    try { localStorage.setItem(K_RATIO, m); } catch (e) { /* */ }
    applyRatio(v);
  }

  /* ---------------- 字幕 ---------------- */
  const K_SUB = 'liteflix-sub-pref';
  const SUBS = {
    cues: [], delay: 0, size: 'm', pos: 'bottom', label: '', el: null, video: null, idx: 0,
    prefs() {
      try { return JSON.parse(localStorage.getItem(K_SUB) || '{}') || {}; } catch (e) { return {}; }
    },
    savePrefs() {
      try { localStorage.setItem(K_SUB, JSON.stringify({ delay: this.delay, size: this.size, pos: this.pos })); } catch (e) { /* */ }
    },
    init() {
      const p = this.prefs();
      this.delay = Number(p.delay) || 0;
      this.size = p.size || 'm';
      this.pos = p.pos || 'bottom';
    }
  };

  function encQ(x) { return encodeURIComponent(String(x || '').replace(/\s+/g, ' ').trim()).replace(/%20/g, '+'); }

  // 壳子代发（浏览器直连字幕站会被 CORS 挡）
  function bridgeGet(url) {
    const n = window.LiteFlixNative;
    if (!n || !n.httpGetText) return '!需要 2.6.0 以上的 App';
    try { return String(n.httpGetText(url) || ''); } catch (e) { return '!' + e.message; }
  }

  function tsec(h, m, s, ms) {
    return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number('0.' + (ms || 0));
  }

  // SRT / VTT → cues
  function parseSrt(text) {
    const out = [];
    const src = String(text).replace(/\r/g, '').replace(/^\uFEFF/, '');
    const re = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})[^\n]*\n([\s\S]*?)(?=\n{2,}|\n*$)/g;
    let m;
    while ((m = re.exec(src))) {
      const body = m[9].replace(/<[^>]+>/g, '').trim();
      if (!body) continue;
      out.push({
        s: tsec(m[1], m[2], m[3], m[4]),
        e: tsec(m[5], m[6], m[7], m[8]),
        t: body
      });
    }
    return out.sort((a, b) => a.s - b.s);
  }

  // ASS / SSA → cues（去掉样式标签，保留文字和换行）
  function parseAss(text) {
    const out = [];
    String(text).replace(/\r/g, '').split('\n').forEach((line) => {
      if (!/^Dialogue:/i.test(line)) return;
      const f = line.slice(9).split(',');
      if (f.length < 10) return;
      const tm = /(\d+):(\d{2}):(\d{2})[.:](\d{1,3})/;
      const a = tm.exec(f[1] || '');
      const b = tm.exec(f[2] || '');
      if (!a || !b) return;
      let body = f.slice(9).join(',');
      body = body.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/gi, ' ').trim();
      if (!body) return;
      out.push({ s: tsec(a[1], a[2], a[3], a[4]), e: tsec(b[1], b[2], b[3], b[4]), t: body });
    });
    return out.sort((a, b) => a.s - b.s);
  }

  function parseSubs(text) {
    const s = String(text || '');
    if (/\[Script Info\]/i.test(s) || /^Dialogue:/im.test(s)) return parseAss(s);
    return parseSrt(s);
  }

  function subBox(wrap) {
    let el = $('.dp-sub', wrap);
    if (!el) {
      el = document.createElement('div');
      el.className = 'dp-sub hide';
      wrap.appendChild(el);
    }
    SUBS.el = el;
    return el;
  }

  function paintSubPrefs() {
    const el = SUBS.el;
    if (!el) return;
    el.classList.toggle('top', SUBS.pos === 'top');
    el.classList.remove('s', 'l');
    if (SUBS.size === 's') el.classList.add('s');
    if (SUBS.size === 'l') el.classList.add('l');
  }

  function subsTick() {
    const v = SUBS.video;
    const el = SUBS.el;
    if (!v || !el) return;
    if (!SUBS.cues.length) { el.classList.add('hide'); return; }
    const t = v.currentTime - SUBS.delay;
    let hit = null;
    const cs = SUBS.cues;
    // 从上次位置附近找，正常播放基本一步到位；跳进度就退回二分
    let i = Math.min(SUBS.idx, cs.length - 1);
    if (cs[i] && t >= cs[i].s && t <= cs[i].e) hit = cs[i];
    else if (cs[i + 1] && t >= cs[i + 1].s && t <= cs[i + 1].e) hit = cs[i + 1];
    else {
      let lo = 0, hi = cs.length - 1, at = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (cs[mid].e < t) lo = mid + 1;
        else { at = mid; hi = mid - 1; }
      }
      if (at >= 0 && cs[at].s <= t && cs[at].e >= t) hit = cs[at];
      SUBS.idx = at > 0 ? at : 0;
    }
    if (hit) {
      if (el.textContent !== hit.t) el.textContent = hit.t;
      el.classList.remove('hide');
    } else {
      el.classList.add('hide');
    }
  }

  function subsAttach(wrap, v) {
    SUBS.video = v;
    const el = subBox(wrap);
    paintSubPrefs();
    if (!v.__subBound) {
      v.__subBound = true;
      v.addEventListener('timeupdate', subsTick);
      v.addEventListener('seeked', subsTick);
    }
    subsTick();
  }

  function subsUse(text, label, wrap, v) {
    const cues = parseSubs(text);
    if (!cues.length) { toast('这个字幕解析不出来（只支持 srt / vtt / ass）'); return false; }
    SUBS.cues = cues;
    SUBS.idx = 0;
    SUBS.label = label || '';
    subsAttach(wrap, v);
    toast('字幕已加载：' + cues.length + ' 条');
    return true;
  }

  function subsClear(wrap) {
    SUBS.cues = [];
    SUBS.label = '';
    if (SUBS.el) { SUBS.el.textContent = ''; SUBS.el.classList.add('hide'); }
  }

  // 老 REST 接口只认单语言，写 chi,cht 会 400
  function subSearchUrl(m, imdb) {
    let u = imdb
      ? 'https://rest.opensubtitles.org/search/imdbid-' + imdb
      : 'https://rest.opensubtitles.org/search/query-' + encQ((m && (m.ename || m.name)) || '');
    u += '/sublanguageid-chi';
    if (m && m.type === 'tv') u += '/season-' + state.season + '/episode-' + state.episode;
    return u;
  }

  // 中文片名在 IMDb 里能查到 tt 号（奥德赛 → tt33764258），有号比按名字搜准得多
  function imdbHit(m) {
    const q = String((m && (m.ename || m.name)) || '').trim();
    if (!q) return null;
    const raw = bridgeGet('https://v3.sg.media-imdb.com/suggestion/x/' + encodeURIComponent(q) + '.json?includeVideos=0');
    if (raw.charAt(0) === '!') return null;
    let d = null;
    try { d = JSON.parse(raw); } catch (e) { return null; }
    let list = (d && d.d) || [];
    if (!Array.isArray(list) || !list.length) return null;
    list = list.filter((x) => /^(feature|tv series|tv mini-series|tv movie)$/i.test(String(x.q || '')));
    if (!list.length) return null;
    const yr = Number(String((m && m.year) || '').slice(0, 4)) || 0;
    let best = null;
    if (yr) best = list.find((x) => Math.abs((Number(x.y) || 0) - yr) <= 1) || null;
    if (!best) best = list[0];
    const id = String((best && best.id) || '');
    if (!/^tt\d+$/.test(id)) return null;
    return { id: id.slice(2), title: String(best.l || '') };
  }

  // 片源直链里一般就是发布名，拿它跟字幕文件名对词，能把同名的山寨片排掉
  const URL_STOP = {};
  ('the and for www com m3u8 mp4 hd fhd uhd 1080 720 2160 x264 x265 h264 h265 aac ac3 ddp web dl ' +
   'bluray hdrip cam ts mkv srt chs cht zh cn site api hls index list').split(' ').forEach((t) => { URL_STOP[t] = 1; });

  function urlTokens() {
    const u = String((state.direct && state.direct.url) || '');
    let base = u.split('?')[0].split('/').pop() || '';
    try { base = decodeURIComponent(base); } catch (e) { /* 保持原样 */ }
    return base.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !URL_STOP[t]);
  }

  // 排序：先看跟直链发布名对不对得上，再看跟 IMDb 片名像不像（山寨片会多几个词），最后才是下载量
  function rankSubs(list, title) {
    const toks = urlTokens();
    const tw = String(title || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return list
      .filter((x) => x && x.SubDownloadLink && !/zip/i.test(String(x.SubFormat || '')))
      .map((x) => {
        const hay = ((x.SubFileName || '') + ' ' + (x.MovieReleaseName || '') + ' ' + (x.MovieName || '')).toLowerCase();
        const words = hay.split(/[^a-z0-9]+/).filter(Boolean);
        let hit = 0;
        toks.forEach((t) => { if (hay.indexOf(t) >= 0) hit++; });
        let tscore = 0;
        if (tw.length) {
          const have = tw.filter((w) => hay.indexOf(w) >= 0).length;
          const extra = words.filter((w) => w.length > 2 && !/^\d+$/.test(w) && tw.indexOf(w) < 0 && !URL_STOP[w]).length;
          tscore = have - extra * 0.35;
        }
        return { x, hit, tscore, dl: Number(x.SubDownloadsCnt) || 0 };
      })
      .sort((a, b) => b.hit - a.hit || b.tscore - a.tscore || b.dl - a.dl);
  }

  const K_SUB_AUTO = 'liteflix-sub-auto';

  // 打开直连片源就自动配一条；查不到 IMDb 号就不猜（中文名丢给字幕站只会搜出乱七八糟的）
  function autoSubs(wrap, v) {
    let on = '1';
    try { on = localStorage.getItem(K_SUB_AUTO) || '1'; } catch (e) { /* */ }
    if (on === '0' || SUBS.cues.length) return;
    const m = state.m;
    if (!m || !m.name) return;
    setTimeout(() => {
      if (!document.body.contains(v) || SUBS.cues.length) return;
      if (!state.m || state.m.key !== m.key) return;
      const imdb = imdbHit(m);
      if (!imdb) return;
      const raw = bridgeGet(subSearchUrl(m, imdb.id));
      if (raw.charAt(0) === '!') return;
      let arr = [];
      try { const j = JSON.parse(raw); arr = Array.isArray(j) ? j : []; } catch (e) { return; }
      if (!arr.length) return;
      const best = rankSubs(arr, imdb.title)[0];
      if (!best) return;
      const txt = bridgeGet(best.x.SubDownloadLink);
      if (txt.charAt(0) === '!') return;
      const nm = String(best.x.SubFileName || '').replace(/\.(srt|ass|vtt|ssa|zip)$/i, '');
      subsUse(txt, nm, wrap, v);
    }, 1400);
  }

  function sheetEl(wrap) {
    let s = $('.dp-sheet', wrap);
    if (!s) { s = document.createElement('div'); s.className = 'dp-sheet'; wrap.appendChild(s); }
    return s;
  }
  function closeSheets(wrap) { $$('.dp-sheet', wrap).forEach((s) => s.classList.remove('on')); }

  function showRatioSheet(wrap, v) {
    const s = sheetEl(wrap);
    s.innerHTML = '<h4>画面比例</h4><div class="row">' + RATIOS.map(([k, label]) =>
      `<button type="button" data-r="${k}" class="${getRatio() === k ? 'on' : ''}">${label}</button>`).join('') + '</div>';
    s.classList.add('on');
    s.onclick = (e) => {
      e.stopPropagation();
      const b = e.target.closest('button[data-r]');
      if (!b) return;
      setRatio(v, b.dataset.r);
      closeSheets(wrap);
      toast('画面比例：' + b.textContent);
    };
  }

  function showSubSheet(wrap, v) {
    const s = sheetEl(wrap);
    const row = (k, label, on) => `<button type="button" data-s="${k}" class="${on ? 'on' : ''}">${label}</button>`;
    s.innerHTML = `<h4>字幕${SUBS.label ? '：' + esc(SUBS.label) : ''}</h4>
      <div class="row">
        ${row('find', '搜索中文字幕', !SUBS.cues.length)}
        ${row('url', '粘贴字幕链接', false)}
        ${row('off', '关闭字幕', !SUBS.cues.length)}
      </div>
      <div class="row">${row('size-s', '小字', SUBS.size === 's')}${row('size-m', '中字', SUBS.size === 'm')}${row('size-l', '大字', SUBS.size === 'l')}</div>
      <div class="row">${row('pos', SUBS.pos === 'bottom' ? '字幕在下' : '字幕在上', false)}
        ${row('d-', '延后 0.5s', false)}${row('d+', '提前 0.5s', false)}${row('d0', '延时归零', false)}</div>
      <div id="subList" class="row" style="display:block"></div>`;
    s.classList.add('on');

    s.onclick = (e) => {
      e.stopPropagation();
      const b = e.target.closest('button[data-s], button[data-sub]');
      if (!b) return;
      if (b.dataset.sub) {                       // 选中的字幕条目
        const list = $('#subList', s);
        list.innerHTML = '<div class="sub-item"><span>正在加载字幕…</span></div>';
        setTimeout(() => {
          const txt = bridgeGet(b.dataset.sub);
          if (txt.charAt(0) === '!') { list.innerHTML = '<div class="sub-item"><span>加载失败：' + esc(txt.slice(1)) + '</span></div>'; return; }
          const nm = b.dataset.nm || '';
          if (subsUse(txt, nm, wrap, v)) {
            closeSheets(wrap);
          } else {
            list.innerHTML = '<div class="sub-item"><span>这个字幕格式解析不出来</span></div>';
          }
        }, 30);
        return;
      }
      const k = b.dataset.s;
      if (k === 'find') {
        try { localStorage.setItem(K_SUB_AUTO, '1'); } catch (e) { /* */ }
        const list = $('#subList', s);
        list.innerHTML = '<div class="sub-item"><span>正在搜索「' + esc((state.m && state.m.name) || '') + '」…</span></div>';
        setTimeout(() => {
          const ih = imdbHit(state.m);
          const raw = bridgeGet(subSearchUrl(state.m, ih && ih.id));
          if (raw.charAt(0) === '!') { list.innerHTML = '<div class="sub-item"><span>搜索失败：' + esc(raw.slice(1)) + '</span></div>'; return; }
          let arr = [];
          try { arr = JSON.parse(raw) || []; } catch (e) { arr = []; }
          if (!Array.isArray(arr) || !arr.length) {
            list.innerHTML = '<div class="sub-item"><span>没搜到中文字幕，可以点「粘贴字幕链接」自己找一条</span></div>';
            return;
          }
          arr = rankSubs(arr, ih && ih.title).slice(0, 6).map((r) => r.x);
          list.innerHTML = arr.map((x) => {
            const nm = String(x.SubFileName || '').replace(/\.(srt|ass|vtt|ssa|zip)$/i, '');
            const dl = Number(x.SubDownloadsCnt) || 0;
            return `<button type="button" class="sub-item" data-sub="${esc(x.SubDownloadLink)}" data-nm="${esc(nm)}">
              <b>${esc(nm.slice(0, 46))}</b><span>${esc(x.LanguageName || '中文')} · 下载 ${dl} 次 · ${x.SubFormat || 'srt'}</span></button>`;
          }).join('');
        }, 30);
        return;
      }
      if (k === 'url') {
        const u = prompt('粘贴字幕直链（.srt / .vtt / .ass）');
        if (!u) return;
        const txt = bridgeGet(u.trim());
        if (txt.charAt(0) === '!') { toast('加载失败：' + txt.slice(1)); return; }
        if (subsUse(txt, '外部字幕', wrap, v)) closeSheets(wrap);
        return;
      }
      if (k === 'off') {
        subsClear(wrap);
        try { localStorage.setItem(K_SUB_AUTO, '0'); } catch (e) { /* */ }
        closeSheets(wrap);
        toast('已关闭字幕，本片不再自动配');
        return;
      }
      if (k === 'size-s' || k === 'size-m' || k === 'size-l') {
        SUBS.size = k.slice(-1);
      } else if (k === 'pos') {
        SUBS.pos = SUBS.pos === 'bottom' ? 'top' : 'bottom';
      } else if (k === 'd-') {
        SUBS.delay += 0.5;
      } else if (k === 'd+') {
        SUBS.delay -= 0.5;
      } else if (k === 'd0') {
        SUBS.delay = 0;
      }
      SUBS.savePrefs();
      paintSubPrefs();
      subsTick();
      toast('字幕延时 ' + (SUBS.delay > 0 ? '延后 ' : SUBS.delay < 0 ? '提前 ' : '') + Math.abs(SUBS.delay) + 's');
    };
  }

  SUBS.init();

  // 单点只切控件，双点暂停/播放；独立按钮和滑动不参与点按判定。
  function mountControls(wrap, v, allowToggle = () => true) {
    const top=document.createElement('div');
    top.className='dp-top';
    top.innerHTML='<button class="icon-back" type="button" aria-label="返回播放器上一页">'+ICON.back+'</button><span class="dp-title"></span>';
    $('.dp-title',top).textContent=state.m?.name||'离线播放';
    wrap.appendChild(top);
    const bar = document.createElement('div');
    bar.className = 'dp-bar';
    bar.innerHTML = `<button class="dp-pp" type="button" aria-label="播放/暂停">${ICON.play}</button>
      <span class="dp-t dp-cur">0:00</span>
      <div class="dp-track" role="slider" tabindex="0" aria-label="播放进度" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0">
        <div class="dp-buf"></div><div class="dp-played"></div><div class="dp-knob"></div>
      </div>
      <span class="dp-t dp-dur">--:--</span>
      <button class="dp-txt" type="button" data-ext="ratio" aria-label="画面比例">比例</button>
      <button class="dp-txt" type="button" data-ext="sub" aria-label="字幕">字幕</button>
      <button class="dp-fs" type="button" aria-label="全屏">${ICO_FULL}</button>`;
    wrap.appendChild(bar);
    applyRatio(v);
    const bxR = $('.dp-txt[data-ext="ratio"]', bar);
    const bxS = $('.dp-txt[data-ext="sub"]', bar);
    if (bxR) bxR.onclick = (e) => { e.stopPropagation(); showRatioSheet(wrap, v); };
    if (bxS) bxS.onclick = (e) => { e.stopPropagation(); showSubSheet(wrap, v); };
    if (wrap.id === 'pWrap') autoSubs(wrap, v);

    // 缓存卡住时的转圈，和左右滑动调进度的提示
    const spin = document.createElement('div');
    spin.className = 'dp-spin';
    spin.innerHTML = '<i></i>';
    wrap.appendChild(spin);
    const hud = document.createElement('div');
    hud.className = 'dp-hud';
    wrap.appendChild(hud);
    const prompt=document.createElement('div');
    prompt.className='dp-tap-prompt';prompt.hidden=true;prompt.setAttribute('role','status');
    wrap.appendChild(prompt);

    const pp = $('.dp-pp', bar);
    const track = $('.dp-track', bar);
    const buf = $('.dp-buf', bar);
    const played = $('.dp-played', bar);
    const knob = $('.dp-knob', bar);
    const cur = $('.dp-cur', bar);
    const dur = $('.dp-dur', bar);
    const blocked='.dp-top,.dp-bar,.dp-kick,.dp-sheet,button,input,textarea,select,a,[contenteditable]';
    const cleanup=[];
    let spinTimer=null, chromeTimer=null, cueTimer=null, tapTimer=null, pending=null;
    let visible=false, disposed=false, scrub=null, press=null;
    function listen(el,k,handler,opts){
      el.addEventListener(k,handler,opts); cleanup.push(()=>el.removeEventListener(k,handler,opts));
    }
    function setChrome(on){
      visible=on;wrap.classList.toggle('dp-chrome-visible',on);
      for(const part of [top,bar]){part.inert=!on;part.setAttribute('aria-hidden',String(!on));}
    }
    function idle(){
      clearTimeout(chromeTimer);chromeTimer=null;
      if(disposed||v.paused||v.ended||!visible||press||scrub||$('.dp-sheet.on',wrap)||
         document.activeElement?.matches?.('.dp-top :focus-visible,.dp-bar :focus-visible'))return;
      chromeTimer=setTimeout(()=>{if(!disposed&&!v.paused&&!$('.dp-sheet.on',wrap))setChrome(false);},3200);
    }
    function reveal(){setChrome(true);idle();}
    function hint(text){
      clearTimeout(cueTimer);prompt.hidden=false;prompt.textContent=text;
      cueTimer=setTimeout(()=>{prompt.hidden=true;prompt.textContent='';},900);
    }
    function cancelTap(){clearTimeout(tapTimer);tapTimer=null;pending=null;}
    function togglePlayback(){
      cancelTap();if(disposed||v.error)return;reveal();if(!allowToggle())return;
      if(!v.paused){v.pause();hint('已暂停');}
      else v.play().then(()=>{if(!disposed&&!v.paused)hint('继续播放');}).catch(()=>{if(!disposed)reveal();});
    }
    function single(){cancelTap();if(!disposed){setChrome(!visible);idle();}}
    function tap(e){
      if(pending&&e.pointerType===pending.type&&performance.now()-pending.at<=280&&
         Math.hypot(e.clientX-pending.x,e.clientY-pending.y)<=26){togglePlayback();return;}
      if(pending)single();
      pending={at:performance.now(),type:e.pointerType,x:e.clientX,y:e.clientY};tapTimer=setTimeout(single,280);
    }
    const durOf = () => Number.isFinite(v.duration) ? Math.max(0,v.duration) : 0;
    const paint = () => {
      const d = durOf();
      const p = d ? Math.min(1, Math.max(0, v.currentTime / d)) : 0;
      played.style.width = (p * 100) + '%';
      knob.style.left = (p * 100) + '%';
      // 只画播放头之后的连续缓冲，不把跳转前或更远的缓存画满。
      const ahead=d ? Math.min(Math.max(0,d-v.currentTime), RECOVERY.bufferAhead(v.buffered,v.currentTime)) : 0;
      buf.style.left = (p * 100) + '%';
      buf.style.width = ((d ? ahead / d : 0) * 100) + '%';
      cur.textContent = fmtT(v.currentTime);
      dur.textContent = d ? fmtT(d) : '--:--';
      track.setAttribute('aria-valuemax',String(Math.round(d)));
      track.setAttribute('aria-valuenow',String(Math.round(d?Math.min(d,v.currentTime):0)));
      track.setAttribute('aria-valuetext',fmtT(v.currentTime));
    };

    let terminal=false;
    const showSpin = () => {
      if (spinTimer || terminal) return;
      spinTimer = setTimeout(() => spin.classList.add('on'), 320);
    };
    const hideSpin = () => {
      clearTimeout(spinTimer);
      spinTimer = null;
      spin.classList.remove('on');
    };

    const syncPP = () => {
      pp.innerHTML = v.paused ? ICON.play : ICO_PAUSE;
      pp.setAttribute('aria-label',v.paused?'播放':'暂停');
      const msg = $('#pMsg');
      if (msg && document.body.contains(v)) msg.textContent = v.paused
        ? msg.textContent.replace('播放中', '已暂停')
        : msg.textContent.replace('已暂停', '播放中');
    };

    // 点进度条任意位置跳转
    const canSeek = () => !disposed&&!terminal&&!v.error&&allowToggle();
    const clampSeek = (d, at) => Math.max(0, Math.min(d - Math.min(.5, d * .01 + (d>=5?.02:0)), at));
    const seekAt = (clientX) => {
      if(!canSeek())return;
      const r = track.getBoundingClientRect();
      const d = durOf();
      const ratio = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
      if (d) v.currentTime = clampSeek(d, ratio * d);
      return ratio;
    };
    listen(track,'pointerdown',e=>{
      if(e.isPrimary===false||e.button!==0)return;
      cancelTap();scrub={id:e.pointerId};reveal();
      try{track.setPointerCapture(e.pointerId);}catch(_){}
      seekAt(e.clientX);paint();e.stopPropagation();
    });
    listen(track,'pointermove',e=>{
      if(scrub?.id!==e.pointerId)return;seekAt(e.clientX);paint();e.stopPropagation();
    });
    for(const type of ['pointerup','pointercancel','lostpointercapture'])listen(track,type,e=>{
      if(scrub?.id!==e.pointerId)return;
      scrub=null;if(e.type==='pointerup'){seekAt(e.clientX);paint();}idle();
    });
    listen(track,'keydown',e=>{
      const d=durOf();
      if(!canSeek()||!d||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();cancelTap();reveal();
      const at=e.key==='Home'?0:e.key==='End'?d:v.currentTime+(e.key==='ArrowLeft'?-5:5);
      v.currentTime=clampSeek(d,at);paint();
    });

    const nat = window.LiteFlixNative;
    const volNow = () => {
      if (nat && nat.getVolume) { try { const n = nat.getVolume(); if (n >= 0) return n; } catch (e) { /* 老壳子 */ } }
      return Math.round((Number(v.volume) || 0) * 100);
    };
    const volSet = (pct) => {
      const p = Math.max(0, Math.min(100, Math.round(pct)));
      if (nat && nat.setVolume) { try { nat.setVolume(p); } catch (e) { /* */ } }
      try { v.volume = p / 100; } catch (e) { /* */ }
      return p;
    };
    const brNow = () => {
      if (nat && nat.getBrightness) { try { const n = nat.getBrightness(); if (n >= 0) return n; } catch (e) { /* 老壳子 */ } }
      return 50;
    };
    const brSet = (pct) => {
      const p = Math.max(1, Math.min(100, Math.round(pct)));
      if (nat && nat.setBrightness) { try { nat.setBrightness(p); } catch (e) { /* */ } }
      return p;
    };
    listen(wrap,'pointerdown',e=>{
      if(e.isPrimary===false){cancelTap();press=null;hud.classList.remove('on');return;}
      if(e.target.closest(blocked)){cancelTap();return;}
      if(e.button!==0)return;
      clearTimeout(chromeTimer);
      const pos=wrap.getBoundingClientRect(), vol=volNow(), bright=brNow();
      press={id:e.pointerId,x:e.clientX,y:e.clientY,at:performance.now(),axis:'',to:null,sheet:!!$('.dp-sheet.on',wrap),
        side:e.clientX-pos.left<pos.width/2?'l':'r',t0:Number(v.currentTime)||0,vol0:vol,vol,br0:bright,br:bright};
      try{wrap.setPointerCapture(e.pointerId);}catch(_){}
    },true);
    listen(wrap,'pointermove',(e) => {
      const sw=press;
      if(sw?.id!==e.pointerId||sw.sheet)return;
      const dx = e.clientX - sw.x;
      const dy = e.clientY - sw.y;
      if (!sw.axis) {
        if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
        cancelTap();
        sw.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      }
      const w = Math.max(320, wrap.clientWidth);
      const h = Math.max(240, wrap.clientHeight);
      if (sw.axis === 'x') {
        if(!canSeek())return;
        const d = durOf();
        if (!d) return;
        sw.to = clampSeek(d, sw.t0 + (dx / w) * 90);
        const diff = sw.to - sw.t0;
        hud.textContent = (diff >= 0 ? '快进 +' : '快退 -') + fmtT(Math.abs(diff)) + '  →  ' + fmtT(sw.to);
        hud.classList.add('on');
        played.style.width = (sw.to / d * 100) + '%';
        knob.style.left = (sw.to / d * 100) + '%';
        cur.textContent = fmtT(sw.to);
      } else {
        if (sw.side === 'l') {
          sw.br = brSet(sw.br0 - (dy / h) * 100);
          hud.textContent = '亮度 ' + sw.br + '%';
        } else {
          sw.vol = volSet(sw.vol0 - (dy / h) * 100);
          hud.textContent = '音量 ' + sw.vol + '%';
        }
        hud.classList.add('on');
      }
    });
    function endSwipe(e){
      const sw=press;if(sw?.id!==e.pointerId)return;
      press=null;hud.classList.remove('on');
      const brief=e.type==='pointerup'&&!sw.axis&&performance.now()-sw.at<500&&
        Math.abs(e.clientX-sw.x)<12&&Math.abs(e.clientY-sw.y)<12;
      if(e.type==='pointerup'&&sw.axis==='x'&&Number.isFinite(sw.to)&&canSeek())v.currentTime=sw.to;
      if(brief&&sw.sheet){cancelTap();closeSheets(wrap);reveal();}
      else if(brief)tap(e);
      else{cancelTap();idle();}
      paint();
    }
    for(const type of ['pointerup','pointercancel','lostpointercapture'])listen(wrap,type,endSwipe);
    listen(pp,'click',e=>{e.stopPropagation();togglePlayback();});
    listen($('.dp-fs',bar),'click',e=>{e.stopPropagation();cancelTap();toggleLandscape();reveal();});
    listen($('button',top),'click',e=>{e.stopPropagation();closePlayer();});
    listen(wrap,'focusin',e=>{if(e.target.closest('.dp-top,.dp-bar,.dp-sheet'))reveal();});
    listen(wrap,'focusout',idle);
    listen(v,'play',()=>{syncPP();reveal();});
    listen(v,'pause',()=>{hideSpin();syncPP();reveal();syncLiveBars();});
    listen(v,'playing',()=>{hideSpin();syncPP();idle();syncLiveBars();});
    listen(v,'canplay',hideSpin);
    listen(v,'waiting',showSpin);listen(v,'stalled',showSpin);listen(v,'seeking',()=>{paint();showSpin();});
    listen(v,'seeked',()=>{paint();if(v.readyState>=3)hideSpin();});
    listen(v,'timeupdate',()=>{paint();if(v.readyState>=3)hideSpin();});
    for(const type of ['progress','loadedmetadata','durationchange'])listen(v,type,paint);
    listen(v,'ended',()=>{hideSpin();syncPP();reveal();});
    setChrome(true);syncPP();paint();idle();
    const stop=()=>{
      disposed=true;cancelTap();clearTimeout(chromeTimer);clearTimeout(cueTimer);hideSpin();
      if(bxR)bxR.onclick=null;if(bxS)bxS.onclick=null;cleanup.forEach(fn=>fn());
    };
    stop.terminal=()=>{terminal=true;hideSpin();};
    return stop;
  }

  function playbackMetric(event,fields) {
    try { if(localStorage.getItem('liteflix-play-debug')==='1') console.debug('[liteflix-playback]',event,fields); }
    catch (_) { /* debugging cannot affect playback */ }
  }
  function stopVodRecovery() {
    state.resume?.flush();
    const old=state.vodRecovery;
    state.vodRecovery=null;
    old?.close();
  }
  function recoverVod(m,ctx,options,first,{point,manual,alreadyFailed}={}) {
    stopVodRecovery();
    const inView=()=>state.vodRecovery===flow && state.m===m && state.season===ctx.season &&
      state.episode===ctx.episode && $('#player')?.classList.contains('open');
    let previous;
    const flow=RECOVERY.create({mode:'vod',autoFallback:false,onlineDelay:120,events:window,onMetric:x=>playbackMetric('vod',x),
      onBlocked:({reason})=>{
        if(!inView())return;
        renderSrcChips();
        const message=reason==='no-source'?'当前线路无匹配':
          reason==='startup-timeout'?'当前线路加载偏慢':'当前线路播放失败';
        setPlayerWaiting('');
        setStatus('fail',message+'，可继续等、重试或手动换线','重试当前线路','reload');
      },
      onStart:async ({token,line,reason,checkpoint})=>{
        if(!inView())return;
        previous=line;
        const request=claimDirect();
        const current=(owner=request)=>inView()&&flow.current(token)&&ownsDirect(owner,m,ctx);
        if(line.kind==='web'){loadLine(m,line.source,false,flow,token);return;}
        if(alreadyFailed&&reason==='initial'){flow.fail(token,'no-source');return;}
        flow.arm(token);
        function finish(res,owner=request){
          if(!current(owner))return;
          flow.resumeLookup=null;
          if(!res){flow.fail(token,'no-source');return;}
          if(!state.directAll.some(x=>x.site.id===res.site.id))state.directAll.push(res);
          mountDirect(m,res,ctx,checkpoint||(initial?point:null),flow,token);
        }
        const initial=reason==='initial'||reason==='manual';
        if(reason==='online'&&line.site){
          // A second manual choice can temporarily own the player. Reuse this lookup if it misses.
          const lookup=MAC.resolveOn(line.site,m,ctx).catch(()=>null);
          flow.resumeLookup=owner=>{
            setPlayerWaiting('正在重试');
            setStatus('','正在重试原线路…','重试','reload');
            lookup.then(match=>finish(match||line.res,owner)).catch(()=>flow.fail(token));
          };
          flow.resumeLookup(request);
          return;
        }
        if(!line.res){setPlayerWaiting('正在重试');setStatus('','正在重新解析可用线路…','重试','reload');}
        let res=initial?line.res:undefined;
        if(!res&&line.site){
          if(reason.endsWith('fallback'))res=state.directAll.find(x=>x.site.id===line.site);
          if(!res)res=await MAC.resolveOn(line.site,m,ctx).catch(()=>null);
          if(!res)res=line.res;
        }
        if(!res&&!line.site){
          const all=await MAC.resolve(m,{...ctx,fresh:true}).catch(()=>null);
          if(current()&&all){state.directAll=rankedVod(m,ctx,all.all);res=state.directAll[0]||all.primary;}
        }
        finish(res);
      },
      onAbandon:(_token,reason)=>{
        flow.resumeLookup=null;
        if(reason==='startup-timeout'&&previous?.kind==='web'){
          H.set(previous.source,'fail');
          const dot=$('#plines .line[data-id="'+previous.source.id+'"] .h');if(dot)dot.className='h fail';
        }
        if(reason==='startup-timeout'&&previous?.site)state.failedSites.add(previous.site);
        clearTimeout(state.playTimer);destroyDirect();state.direct=null;hideFrame();
      },
      onWait:({reason,delay})=>{
        if(!inView())return;
        renderSrcChips();
        const message=reason==='no-source'?'没有可用线路，联网后自动重试':'线路暂不可用，正在等待重试';
        setStatus('fail',message+'（'+Math.round(delay/1000)+' 秒）','立即重试','reload');setPlayerWaiting(message);
      }
    });
    state.vodRecovery=flow;flow.choose(options,first,{manual,checkpoint:point});
  }
  function noVodLine(m,ctx){
    const candidate={key:'catalog',kind:'direct'};
    recoverVod(m,ctx,[candidate],candidate,{alreadyFailed:true});
  }
  function beginDirectRecovery(m,res,ctx,point,manual){
    const first={key:'direct:'+res.site.id,kind:'direct',site:res.site.id,res};
    const known=rankedVod(m,ctx,state.directAll.filter(x=>!x.trial&&x.site.id!==res.site.id).sort((a,b)=>
      qualityRank(b.label)-qualityRank(a.label)||(b.score||0)-(a.score||0)));
    const cached=known.map(x=>({key:'direct:'+x.site.id,kind:'direct',site:x.site.id,res:x}));
    const unknown=MAC.SITES.filter(x=>x.id!==res.site.id&&!known.some(v=>v.site.id===x.id)&&!state.directTried[x.id])
      .map(x=>({key:'direct:'+x.id,kind:'direct',site:x.id}));
    const web=LINES.order().filter(x=>LINES.urlFor(x,m,ctx)).map(x=>({key:'web:'+x.id,kind:'web',source:x}));
    const split=cached.length?0:1;
    recoverVod(m,ctx,[first,...cached.slice(0,1),...unknown.slice(0,split),...web,...cached.slice(1),...unknown.slice(split)],
      first,{point,manual});
  }
  function mountDirect(m, res, ctx, point, recovery, token) {
    if (!recovery) { beginDirectRecovery(m,res,ctx,point,false); return; }
    claimDirect();
    recovery.disarm(token); // valid slow video may preload beyond the discovery timeout
    clearTimeout(state.playTimer);
    hideFrame();
    destroyDirect();
    state.resumeCarry = null;
    state.direct = res;
    state.directSite = res.site.id;
    state.failedSites.delete(res.site.id);

    const stage = $('#pStage');
    if (!stage) return;
    const wrap = document.createElement('div');
    wrap.className = 'dp-wrap';
    wrap.id = 'pWrap';
    const v = document.createElement('video');
    v.id = 'pVideo';
    v.className = 'dp-video';
    v.playsInline = true;
    v.controls = false;
    const identity = RESUME.variant(m, ctx, res);
    point = point || RESUME_STORE.get(identity);
    v.autoplay = false;
    v.preload = 'auto';
    v.poster = PLAYER_POSTER;
    v.setAttribute('aria-label', '直连播放器');
    wrap.appendChild(v);
    stage.appendChild(wrap);
    // 播放器可能在页面下方，先把它滚到视野中间，否则手势和画面都在屏幕外
    try { stage.scrollIntoView({ block: 'center' }); } catch (e) { /* */ }

    renderSrcChips();
    const who = res.site.name + ' · ' + String(res.label || 'm3u8');
    setPlayerWaiting('正在加载画面');
    setStatus('', '直连 ' + who + ' 加载中…', '缓存本集', 'saveOffline');

    let active = true;
    const current = () => active && recovery.current(token) && state.direct === res && $('#pVideo') === v &&
      state.m === m && state.season === ctx.season && state.episode === ctx.episode;
    const qualityStartedAt = Date.now();
    let qualityConfirmed = false;
    let qualityStartupComparable = true;
    const resumeGeneration = RESUME_STORE.generation();
    const session = RESUME.bind(v, identity, point, {
      current: () => current() && !state.directFailed,
      onClear: reason => { if (reason === 'ended' && resumeGeneration === RESUME_STORE.generation()) RESUME_STORE.remove(identity,v.duration); state.resumeCarry = null; recovery.clearProgress(token); },
      localPoint: () => resumeGeneration === RESUME_STORE.generation() ? RESUME_STORE.getLocal(identity) : null,
      onCheckpoint: checkpoint => { if (resumeGeneration === RESUME_STORE.generation()) RESUME_STORE.put(checkpoint); },
      onSettled: (reason) => {
        if (reason === 'duration' || reason === 'live' || reason === 'timeout') {
          toast('这条线路不能安全续播，从当前线路开头播放');
        }
        if (reason==='resumed'&&point&&Number.isFinite(v.currentTime)) playbackMetric('vod-resume',{offsetSeconds:v.currentTime-(session.checkpoint()?.at ?? point.at)});
        nudge();
      },
      onConfirmed: () => {
        if (!qualityConfirmed) {
          qualityConfirmed = true;
          VOD_QUALITY?.confirmed(m,ctx,res.site.id,qualityStartupComparable ? Date.now()-qualityStartedAt : null);
        }
        recovery.progressed(token,session.checkpoint());
        removeOverlay();
        setPlayerWaiting('');
        state.verifiedSite = res.site.id;
        state.failedSites.delete(res.site.id);
        renderSrcChips();
        setStatus('ok', '直连 ' + who + ' 播放中', '缓存本集', 'saveOffline');
      },
      onInterrupted: (event) => {
        state.verifiedSite = null;
        if (event === 'error') state.failedSites.add(res.site.id);
        renderSrcChips();
        const text = { pause: '已暂停', waiting: '缓冲中…', seeking: '正在定位…', ended: '已结束', error: '播放失败' };
        setPlayerWaiting(event === 'waiting' ? '正在缓冲' : '');
        setStatus(event === 'error' ? 'fail' : '', '直连 ' + who + ' ' + text[event], '缓存本集', 'saveOffline');
      }
    });
    state.resume = session;
    if (session.initial === 'identity') toast('这条线路的影片版本或分集无法确认，不继承进度');

    // Gate startup on contiguous prebuffer, after any pending resume seek has settled.
    let overlay = null;
    let inPlay = false, started = false, manualPlay = false;
    const disposeControls=mountControls(wrap,v,()=>current()&&!state.directFailed&&session.allowsPlay()&&started);
    const bornAt = Date.now();
    const removeOverlay = () => { if (overlay) { overlay.remove(); overlay = null; } };
    const showOverlay = () => {
      if ((overlay && overlay.isConnected) || !current() || !v.paused || v.error ||
          state.directFailed || $('#pStatus')?.classList.contains('fail')) return;
      // Waiting for a user gesture is not evidence of a slow source.
      qualityStartupComparable = false;
      setPlayerWaiting('');
      overlay = document.createElement('button');
      overlay.className = 'dp-kick';
      overlay.type = 'button';
      overlay.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5v14l10-7z"/></svg><span>播放</span>';
      recovery.disarm(token);
      overlay.onclick = requestPlayNow;
      wrap.appendChild(overlay);
      setStatus('', '点「播放」开始观看', '缓存本集', 'saveOffline');
    };
    const nudge = () => {
      if (!current() || !session.allowsPlay() || !v.paused || inPlay || started || state.directFailed || v.error) return;
      const elapsed=Date.now()-bornAt;
      const ahead=RECOVERY.bufferAhead(v.buffered,v.currentTime);
      const goal=RECOVERY.vodBufferGoal(elapsed,v.duration,v.currentTime);
      if(v.readyState<2||(!manualPlay&&!RECOVERY.vodBufferReady(ahead,goal,v.duration,v.currentTime))){
        if(elapsed>=3000){
          const status='正在缓冲 '+ahead.toFixed(1)+' / '+goal.toFixed(1)+' 秒';
          if(!manualPlay)setPlayerWaiting(status);
          if(!manualPlay)setStatus('',status+' · 也可点播放提前试播','先播放','vodPlayNow');
        }
        if(elapsed>=15000&&ahead===0)setStatus('fail','当前线路还没有缓冲到画面，可等待、重试或手动换线','重试当前线路','reload');
        return;
      }
      inPlay = true;
      v.play().then(() => { if (current()) removeOverlay(); }).catch((e) => {
        if (e?.name === 'NotAllowedError') showOverlay();
      }).finally(() => { inPlay = false; });
    };
    const requestPlayNow = () => {
      if (!current() || state.directFailed || v.error || v.ended || !v.paused) return;
      if (started) {
        if (session.allowsPlay()) v.play().catch(()=>{});
        return;
      }
      manualPlay = true;
      if (!session.allowsPlay() || v.readyState < 2) {
        setStatus('', '已请求先播放，等画面就绪会在原线路开始', '等待画面', 'vodPlayNow');
      }
      nudge();
    };
    v.addEventListener('liteflix-vod-play-now',requestPlayNow);

    const refreshHeldBuffer = () => {
      if(!current()||!v.paused||v.dataset.vodBufferHold!=='1'||v.ended||state.directFailed)return;
      const b=RECOVERY.vodHeldBuffer(v.buffered,v.duration,v.currentTime,v.readyState);
      const text=(b.ready?'缓冲已就绪':'正在缓冲')+' · 已缓冲 '+b.seconds+' 秒。';
      if(v.dataset.vodHoldLabel===text)return;
      v.dataset.vodHoldLabel=text;
      setStatus('',text,'继续观看','vodPlayNow');
    };
    v.dataset.vodPrefill='1';
    for(const name of ['pause','progress','canplay','loadeddata'])v.addEventListener(name,refreshHeldBuffer);
    v.addEventListener('loadeddata', nudge);
    v.addEventListener('progress', nudge);
    v.addEventListener('canplay', nudge);
    v.addEventListener('seeked', nudge);
    v.addEventListener('play',()=>{ started=true; delete v.dataset.vodBufferHold; delete v.dataset.vodHoldLabel; });
    v.addEventListener('timeupdate',()=>{if(current()&&!state.directFailed&&state.verifiedSite===res.site.id&&!v.seeking&&!v.paused)recovery.progressed(token,session.checkpoint());});
    v.addEventListener('playing',()=>recovery.arm(token));
    v.addEventListener('pause',()=>{
      if(current()&&!state.directFailed&&v.readyState>=2){
        if(!qualityConfirmed)qualityStartupComparable=false;
        recovery.disarm(token);
      }
    });
    const playTimer = setInterval(()=>{
      if(!current()||v.ended||state.directFailed)return;
      if(!started){session.checkGap();nudge();}
      else if(v.dataset.vodBufferHold==='1'&&v.paused)refreshHeldBuffer();
      else if(stallStart&&!v.paused&&!v.seeking&&Date.now()-stallStart>=3000){
        const ahead=RECOVERY.bufferAhead(v.buffered,v.currentTime).toFixed(1);
        setStatus('', '当前线路卡顿，前方已缓冲 '+ahead+' 秒。可先缓一会或手动换线', '先缓一会', 'vodBufferHold');
      }
    },500);
    let recovered = false;
    const failed = () => {
      if (!current() || state.directFailed) return;
      // Save the last safe position for manual switches before the session stops accepting events.
      session.flush();
      state.resumeCarry = session.checkpoint();
      state.directFailed = true;
      VOD_QUALITY?.failed(m,ctx,res.site.id);
      // Stop cached frames at failure. Session callbacks now ignore the resulting pause.
      v.pause();
      disposeControls?.terminal?.();
      state.verifiedSite = null;
      state.failedSites.add(res.site.id);
      recovery.fail(token,'fatal');
    };

    // Once played, HLS continues buffering the same source. Stalls never switch sources.
    const frameRequest=v.requestVideoFrameCallback?.(()=>{if(current())playbackMetric('vod-first-decoded-frame',{elapsedMs:Date.now()-bornAt});});
    let stalls = 0;
    let stallStart = 0;
    let stallAcc = 0;
    let metricPauseAt = null;
    let metricPausedMs = 0;
    const beginStall = () => {
      if (!current() || !session.allowsPlay() || v.paused || v.seeking) return;
      if (!stallStart) stallStart = Date.now();
    };
    const endMetricPause = (now) => {
      if (metricPauseAt === null) return;
      metricPausedMs += Math.max(0, now - metricPauseAt);
      metricPauseAt = null;
    };
    const endStall = () => {
      if (stallStart) {
        const now = Date.now();
        endMetricPause(now);
        stallAcc += now - stallStart;
        stallStart = 0;
      }

    };
    v.addEventListener('waiting', () => { if (v.currentTime > 0.5) stalls++; beginStall(); });
    v.addEventListener('stalled', beginStall);
    v.addEventListener('pause', () => {
      if (current() && stallStart && metricPauseAt === null) metricPauseAt = Date.now();
    });
    v.addEventListener('play', () => endMetricPause(Date.now()));
    v.addEventListener('playing',endStall);
    state.mountCleanup = () => {
      active = false;
      clearTimeout(proxyUnknownErrorTimer);
      disposeControls?.();
      v.removeEventListener('liteflix-vod-play-now',requestPlayNow);
      if(frameRequest!==undefined)v.cancelVideoFrameCallback?.(frameRequest);
      endStall();
      if(stalls>0)playbackMetric('vod-buffering',{count:stalls,totalMs:Math.max(0,stallAcc-metricPausedMs)});
      clearInterval(playTimer);
      session.dispose();
    };

    let proxyUnknownErrorTimer = null;
    if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({
        // Do not round a resume point near a segment end into the next fragment.
        ...(session.initial === 'pending' ? {maxFragLookUpTolerance: 0} : {}),
        maxBufferLength: 24,
        backBufferLength: 40
      });
      state.hls = hls;
      hls.on(window.Hls.Events.BUFFER_APPENDED,refreshHeldBuffer);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (!current()) return;
        if (proxyRetried) { proxyManifestParsed = true; clearTimeout(proxyUnknownErrorTimer); proxyUnknownErrorTimer = null; proxyUnknownGraceUntil = Date.now() + 2000; }
        buildQuality(m, res, ctx);
        nudge();
      });
      // 广告：解析出区间后，播到里面就自动跳过去（不删分片，判错也不丢内容）
      state.ads = [];
      state.adSkips = 0;
      hls.on(window.Hls.Events.LEVEL_LOADED, (evt, data) => {
        if (!current()) return;
        if (data?.details?.live) session.onLive();
        const found = adWindows(data && data.details);
        if (found.length) state.ads = found;
      });
      const skipAd = () => {
        if (!session.allowsPlay() || SET.get().skipAds === false) return;
        if (!state.ads || !state.ads.length || !document.body.contains(v)) return;
        if (state.adSkips >= 20) return;
        const t = Number(v.currentTime) || 0;
        const hit = state.ads.find((a) => t >= a.start && t < a.end - 0.6);
        if (!hit) return;
        state.adSkips++;
        const secs = Math.round(hit.end - hit.start);
        try { v.currentTime = hit.end + 0.2; } catch (e) { return; }
        toast('跳过 ' + secs + ' 秒广告');
      };
      v.addEventListener('timeupdate', skipAd);

      hls.on(window.Hls.Events.LEVEL_SWITCHED, () => {
        const cur = $('#pQ .on');
        if (current() && state.verifiedSite === res.site.id && !v.paused && !v.seeking && v.readyState >= 2 &&
            cur && cur.dataset.l === '-1' && hls.levels[hls.currentLevel]) {
          const h = hls.levels[hls.currentLevel].height;
          setStatus('ok', '直连 ' + who + (h ? ' · ' + h + 'P' : '') + ' 播放中', '缓存本集', 'saveOffline');
        }
      });
      hls.on(window.Hls.Events.ERROR, (evt, data) => {
        if (!current() || !data || !data.fatal) return;
        if (proxyRetried && hlsErrorUrl(data) === res.url) return; // old direct request after retry
        if (proxyRetried && !hlsErrorUrl(data) && isZeroStatusManifestError(data)) {
          if (proxyManifestParsed && Date.now() <= proxyUnknownGraceUntil) return;
          if (!proxyManifestParsed && !proxyUnknownErrorTimer) {
            proxyUnknownErrorTimer = setTimeout(() => { proxyUnknownErrorTimer = null; if (current() && !proxyManifestParsed) failed(); }, 25000);
          }
          if (!proxyManifestParsed) return;
        }
        if (!proxyRetried && shouldRetryHttpsManifest(res.url, data)) {
          proxyRetried = true;
          hls.loadSource(proxyUrl(res.url));
          return;
        }
        if (!recovered && data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          recovered = true;
          try { hls.recoverMediaError(); return; } catch (_) { /* report failure on this line */ }
        }
        failed();
      });
      let proxyRetried = false, proxyManifestParsed = false, proxyUnknownGraceUntil = 0;
      hls.loadSource(throughProxy(res.url));
      hls.attachMedia(v);
    } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = throughProxy(res.url);
      nudge();
    } else {
      setStatus('fail', '这台设备不支持 HLS 直连，可手动选网页线路');
      failed();
      return;
    }

    v.addEventListener('error', failed);
  }

  // 标签上的画质，用来在自动换源时优先挑 “更好的那家”
  function qualityRank(label) {
    const s = String(label || '').toLowerCase();
    if (/tc|\bts\b|枪版|抢先|预览|样片|预告|花絮|试看|trailer|preview|teaser/.test(s)) return -1;
    if (/4k|2160|蓝光|原盘|原画/.test(s)) return 3;
    if (/1080|超清|\bhd\b|高清中字/.test(s)) return 2;
    if (/720|高清|正片|hd/.test(s)) return 1;
    if (/tc|ts|枪版|抢先|预览|样片/.test(s)) return -1;
    return 0;
  }

  async function nextDirect(m, failed, ctx) {
    if (state.m !== m || state.season !== ctx.season || state.episode !== ctx.episode ||
        (failed && state.direct !== failed)) return;
    if (state.selecting) return;
    const point = lastDirectPoint(m, ctx);
    stopVodRecovery();
    const request = claimDirect();
    if (failed?.site) {
      state.directTried[failed.site.id] = true;
      state.failedSites.add(failed.site.id);
    }
    destroyDirect();
    state.direct = null;
    state.resumeCarry = point;
    renderSrcChips();
    const rest = rankedVod(m,ctx,MAC.SITES.filter((site) => !state.directTried[site.id]));
    for (const site of rest) {
      if (!ownsDirect(request, m, ctx)) return;
      state.directTried[site.id] = true;
      setPlayerWaiting('正在切换线路');
      setStatus('', '上一条线不可用，正在接入 ' + site.name + '…', '改用网页线路', 'webfirst');
      let res = state.directAll.find((r) => r.site.id === site.id);
      if (!res) res = await MAC.resolveOn(site.id, m, ctx).catch(() => null);
      if (!ownsDirect(request, m, ctx)) return;
      if (!res) continue;
      if (!state.directAll.some((r) => r.site.id === res.site.id)) state.directAll.push(res);
      mountDirect(m, res, ctx, point);
      return;
    }
    showFrame();
    renderSrcChips();
    const line = H.firstUsable(LINES.order().filter((l) => LINES.urlFor(l, m, ctx)), m, ctx);
    if (line) loadLine(m, line);
    else setStatus('fail', '这部片暂时没有可用线路，可以重试', '重试', 'reload');
  }

  async function switchDirect(siteId) {
    const m = state.m;
    if (!m) return;
    const ctx = { season: state.season, episode: state.episode };
    if (state.direct?.site.id === siteId && !state.directFailed && !state.selecting) return;
    const held=state.vodRecovery;
    held?.hold();
    const request = claimDirect();
    const fallbackPoint = lastDirectPoint(m, ctx);
    state.selecting = request;
    let res = state.directAll.find((r) => r.site.id === siteId);
    if (!res) {
      setStatus('', '正在解析 ' + siteId + '…');
      res = await MAC.resolveOn(siteId, m, ctx).catch(() => null);
    }
    if (!ownsDirect(request, m, ctx)) return;
    state.selecting = 0;
    if (!res) {
      state.directTried[siteId] = true;
      renderSrcChips();
      held?.release();
      // A deferred reconnect can already own the player while its lookup is pending.
      if (!ownsDirect(request, m, ctx)) return;
      if (held?.resumeLookup) return held.resumeLookup(request);
      if (state.direct) setStatus(state.directFailed?'fail':'', '所选线路无匹配，未切换原线路', '重试原线路', 'reload');
      else setStatus('fail', '这家没有这部片，可以换一家或重试', '重试', 'reload');
      return;
    }
    if (!state.directAll.some((r) => r.site.id === res.site.id)) state.directAll.push(res);
    delete state.directTried[siteId];
    VOD_QUALITY?.select(m,ctx,siteId);
    beginDirectRecovery(m,res,ctx,lastDirectPoint(m,ctx)||fallbackPoint,true);
  }

  function useWebLines() {
    const m = state.m;
    if (!m) return;
    claimDirect();
    state.resumeCarry = null;
    const ctx = { season: state.season, episode: state.episode };
    destroyDirect();
    state.direct = null;
    showFrame();
    renderSrcChips();
    const lines = LINES.order().filter((l) => LINES.urlFor(l, m, ctx));
    const line = H.firstUsable(lines, m, ctx) || lines[0];
    if (line) loadLine(m, line);
    else noVodLine(m,ctx);
  }

  /* ---------------- 真下载：交给壳子的原生下载器 ---------------- */
  function mb(n) {
    const b = Number(n) || 0;
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
    if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(b / 1024)) + ' KB';
  }

  function nativeBridge() { return global.LiteFlixNative || null; }

  function saveOffline() {
    const m = state.m;
    const d = state.direct;
    if (!m) return toast('先打开一部片');
    if (!d) return toast('还没解析到直连片源，这一集存不了');
    const nb = nativeBridge();
    if (!nb || typeof nb.download !== 'function') return toast('这个安装包不带下载器，装 2.0.0 以上版本');
    const id = (m.key + '_s' + state.season + 'e' + state.episode).replace(/[^a-zA-Z0-9_]+/g, '_');
    const label = m.name + (m.type === 'tv' ? ' 第' + state.episode + '集' : '');
    try { nb.download(id, label, d.url); } catch (e) { return toast('下载启动失败'); }
    state.dlId = id;
    pollDownload(id, label);
  }

  function pollDownload(id, label) {
    clearInterval(state.dlTimer);
    setStatus('', '正在缓存 ' + label + '：准备中…', '取消', 'cancelDl');
    state.dlTimer = setInterval(() => {
      const nb = nativeBridge();
      if (!nb || typeof nb.dlStatus !== 'function') return;
      let s = null;
      try { s = JSON.parse(nb.dlStatus(id)); } catch (e) { return; }
      if (!s) return;
      if (s.state === 'run') {
        const pct = s.total ? Math.floor((s.done * 100) / s.total) : 0;
        setStatus('', '正在缓存 ' + label + '：' + pct + '%（' + mb(s.bytes) + '）', '取消', 'cancelDl');
      } else if (s.state === 'done') {
        clearInterval(state.dlTimer); state.dlTimer = null;
        setStatus('ok', '已缓存到手机：' + label + '（' + mb(s.bytes) + '）', '再存一集', 'saveOffline');
        toast('缓存完成，可在「我的 → 下载缓存」离线播放');
      } else if (s.state === 'fail') {
        clearInterval(state.dlTimer); state.dlTimer = null;
        setStatus('fail', '缓存失败：' + (s.err || '未知原因'), '重试', 'saveOffline');
      }
    }, 800);
  }

  // 解析清单、拿到 metadata、甚至 play() 成功都不能说明画面已动。
  // 只检查当前 video：playing 后有图像尺寸、可用画面数据和自然前进的时间轴。
  function observePlayback(v, current, report) {
    let anchor = null, confirmed = false;
    v.addEventListener('playing', () => { anchor = v.currentTime; });
    v.addEventListener('seeked', () => { if (anchor !== null) anchor = v.currentTime; });
    v.addEventListener('timeupdate', () => {
      if (confirmed || anchor === null || !current() || v.paused || v.seeking || v.ended) return;
      if (v.readyState < 2 || !(v.videoWidth > 0 && v.videoHeight > 0) || !(v.currentTime > anchor)) return;
      confirmed = true;
      report('playing');
    });
    ['pause', 'waiting', 'ended', 'error'].forEach((event) => v.addEventListener(event, () => {
      anchor = null;
      if ((!confirmed && event !== 'error' && event !== 'ended') || !current()) return;
      confirmed = false;
      report(event);
    }));
  }

  function openOfflinePlayer(it) {
    stopVodRecovery();
    claimDirect();
    state.resumeCarry = null;
    clearTimeout(state.playTimer);
    destroyDirect();
    state.m = null;
    state.direct = null;
    $('#player').innerHTML = `
      <div class="p-head"><button class="icon-back" data-act="closePlayer">${ICON.back}</button>
        <div class="ttl">${esc(it.name || it.id)}<div class="sub">离线缓存 · ${mb(it.bytes)}</div></div></div>
      <div class="p-frame" id="pStage"><div class="dp-wrap" id="pWrap">
        <video id="pVideo" class="dp-video" poster="${PLAYER_POSTER}" playsinline controls autoplay></video></div></div>
      <div class="p-status" id="pStatus"><span class="dot"></span><span id="pMsg">正在读取本地文件…</span></div>
      <div class="p-body"><div class="p-empty">这一段存在手机里，不联网也能看。删掉缓存这里就打不开了。</div></div>`;
    $('#player').classList.add('open');
    const v = $('#pVideo');
    v.controls = false;
    state.mountCleanup=mountControls($('#pWrap'),v);
    const url = 'https://offline.liteflix.local/' + encodeURIComponent(it.id) + '/index.m3u8';
    const current = () => $('#pVideo') === v;
    observePlayback(v, current, (event) => {
      const status = { playing: '离线播放中，不联网', waiting: '正在读取本地文件…', pause: '已暂停', ended: '已结束', error: '缓存读取失败' };
      setStatus(event === 'playing' ? 'ok' : event === 'error' ? 'fail' : '', status[event]);
    });
    if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ maxBufferLength: 24 });
      state.hls = hls;
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => { if (current()) v.play().catch(() => {}); });
      hls.on(window.Hls.Events.ERROR, (e, d) => { if (current() && d && d.fatal) setStatus('fail', '这个缓存读不出来：' + (d.details || d.type || '')); });
      hls.loadSource(url);
      hls.attachMedia(v);
    } else {
      v.src = url;
    }
  }

  function loadLine(m,line,concurrentDirect,recovery,token) {
    if(!concurrentDirect&&!recovery){
      const ctx={season:state.season,episode:state.episode};
      const lines=LINES.order().filter(x=>x.id!==line.id&&LINES.urlFor(x,m,ctx));
      const options=[line,...lines].map(source=>({key:'web:'+source.id,kind:'web',source}));
      recoverVod(m,ctx,options,options[0],{manual:true});return;
    }
    const old = $('#pframe');
    if (!old) return;
    const request = concurrentDirect ? state.directRequest : claimDirect();
    const frame = old.cloneNode(false);
    old.onload = old.onerror = null;
    setPlayerWaiting('');
    state.resumeCarry = null;
    destroyDirect();
    state.direct = null;
    renderSrcChips();
    const ctx = { season: state.season, episode: state.episode };
    const url = LINES.urlFor(line, m, ctx);
    const current = () => (!recovery||recovery.current(token))&&ownsDirect(request,m,ctx)&&$('#pframe')===frame&&!state.direct;
    state.lineId = line.id;
    state.loaded = false;
    const st = $('#pStatus'), msg = $('#pMsg');
    if (st) { st.className = 'p-status'; }
    if (msg) msg.textContent = '正在连接 ' + shortLine(line.label) + '…';
    $$('#plines .line').forEach((b) => b.classList.toggle('on', b.dataset.id === line.id));
    const sub = $('#pSub');
    if (sub) sub.textContent = typeName(m) + ' · ' + m.year + (m.type === 'tv' ? ' · 第' + state.season + '季第' + state.episode + '集' : '');
    frame.onload = () => {
      if (!current()) return;
      state.loaded = true;
      clearTimeout(state.playTimer);
      recovery?.loadedWeb(token);
      const s = $('#pStatus');
      if (s) { s.className = 'p-status'; }
      const m2 = $('#pMsg');
      if (m2) m2.textContent = shortLine(line.label) + ' 网页已打开，播放未确认。手势由网页控制';
    };
    frame.onerror=()=>{if(recovery&&current())recovery.fail(token,'fatal');};
    try { frame.src = url; old.replaceWith(frame); showFrame(); }
    catch { if(recovery)recovery.fail(token);else toast('这条线路地址拼不出来');return; }
    if(recovery){
      recovery.arm(token);
      return;
    }

    clearTimeout(state.playTimer);
    state.playTimer = setTimeout(() => {
      if (!current() || state.loaded) return;
      const s = $('#pStatus'), mm = $('#pMsg');
      if (s) s.className = 'p-status fail';
      if (mm) mm.textContent = '这条线路没加载出来，可继续等或手动换线';
      H.set(line, 'fail');
      const dot = $(`#plines .line[data-id="${line.id}"] .h`);
      if (dot) dot.className = 'h fail';

    }, 12000);
  }

  function switchLine(m, dir) {
    const ctx = { season: state.season, episode: state.episode };
    const lines = LINES.order().filter((l) => LINES.urlFor(l, m, ctx));
    const idx = lines.findIndex((l) => l.id === state.lineId);
    for (let step = 1; step <= lines.length; step++) {
      const cand = lines[(idx + step * (dir || 1) + lines.length) % lines.length];
      if (!cand) continue;
      if (state.skipTried[cand.id]) continue;
      state.skipTried[cand.id] = true;
      loadLine(m, cand);
      return;
    }
    toast('所有线路都试过了，换一集或稍后再试');
  }

  function closePlayer() {
    state.resume?.flush();
    stopVodRecovery();
    // 播放器把窗口亮度接管过，退出时还给系统，不然后面整个 App 都偏暗
    const nb = window.LiteFlixNative;
    if (nb && nb.setBrightness) { try { nb.setBrightness(-1); } catch (e) { /* */ } }
    if (state.forcedLand) {
      state.forcedLand = false;
      const n = window.LiteFlixNative;
      if (n && n.setOrientation) { try { n.setOrientation('free'); } catch (e) { /* */ } }
    }
    clearTimeout(state.playTimer);
    clearInterval(state.dlTimer);
    state.dlTimer = null;
    claimDirect();
    state.resumeCarry = null;
    destroyDirect();
    state.direct = null;
    const f = $('#pframe');
    if (f) f.src = 'about:blank';
    $('#player').classList.remove('open');
    $('#player').innerHTML = '';
    state.m = null;
    if (SUBS.el) { SUBS.el.textContent = ''; SUBS.el.classList.add('hide'); }
    syncLiveBars();
  }

  /* ---------------- 子面板 ---------------- */
  // ---- 检查更新：读 GitHub 上的 latest.json ----
  const APK_FEED = 'https://raw.githubusercontent.com/Enoseboy/liteflix-catalog/main/latest.json';

  // GitHub 直连在国内某些网络会瞬间失败，备几个不加密的加速前缀，谁通用谁
  const GH_MIRRORS = ['', 'https://gh-proxy.com/', 'https://ghproxy.net/'];
  let ghMirror = 0;
  function ghVariants(url) {
    if (!/^https:\/\/raw\.githubusercontent\.com\//.test(url)) return [url];
    const order = [ghMirror].concat([0, 1, 2].filter((i) => i !== ghMirror));
    return order.map((i) => GH_MIRRORS[i] + url);
  }
  async function ghFetchText(url, ms) {
    let last = '';
    for (const u of ghVariants(url)) {
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), ms || 12000);
        let r;
        try { r = await fetch(u, { cache: 'no-store', signal: ctl.signal }); }
        finally { clearTimeout(t); }
        if (!r.ok) { last = 'HTTP ' + r.status; continue; }
        const text = await r.text();
        ghMirror = GH_MIRRORS.indexOf(u.slice(0, u.length - url.length) || '');
        if (ghMirror < 0) ghMirror = 0;
        return text;
      } catch (e) {
        last = (e && e.name === 'AbortError') ? '超时' : ((e && e.message) || '网络不通');
      }
    }
    throw new Error(last || '网络不通');
  }
  function ghFast(url) {
    return GH_MIRRORS[ghMirror] + url;
  }

  function verNum(v) {
    return String(v || '').split('.').map((x) => parseInt(x, 10) || 0);
  }
  function cmpVer(a, b) {
    const x = verNum(a), y = verNum(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  async function checkApk(silent) {
    if (!silent) toast('正在检查更新…');
    try {
      const txt = await ghFetchText(APK_FEED + '?t=' + Date.now(), 12000);
      const j = JSON.parse(txt);
      if (cmpVer(j.version, APP_VER) <= 0) {
        if (!silent) toast('已是最新版本 ' + APP_VER);
        return;
      }
      if (silent) { toast('有新版本 ' + j.version + '，去「我的 → APP 版本」更新'); return; }
      showUpdate(j);
    } catch (e) {
      if (!silent) toast('检查失败：' + (e && e.message ? e.message : '网络不通'));
    }
  }

  function showUpdate(j) {
    const box = $('#panel');
    const kb = j.size ? '（' + Math.round(j.size / 1024) + ' KB）' : '';
    box.innerHTML = `
      <div class="sheet-bar"><button class="icon-back" data-act="closePanel">${ICON.back}</button>
        <h2>发现新版本 ${esc(j.version)}</h2></div>
      <div style="padding:16px">
        <div class="hint">你现在是 ${esc(APP_VER)}，新版 ${esc(j.version)}${kb}。覆盖安装即可，收藏和历史不会丢。</div>
        <div class="p-empty" style="white-space:pre-wrap;padding:12px 0">${esc(j.notes || '修了些问题，建议更新。')}</div>
        <button class="go" data-act="getapk" data-url="${esc(j.url || '')}">下载并安装</button>
        <div class="hint" id="upMsg" style="margin-top:10px">点一下就行，下完会自动弹安装。安卓第一次会问「是否允许安装应用」，同意即可。</div>
      </div>`;
    box.classList.add('open');
  }

  function openPanel(kind) {
    const box = $('#panel');
    let title = '', body = '', mount = null;

    if (kind === 'fav') {
      const list = S.favorites().map((x) => L.byId(x.key)).filter(Boolean);
      title = '我的收藏';
      body = list.length ? `<div class="grid3" style="padding:16px">${list.map((m) => card(m)).join('')}</div>`
        : emptyBox('还没有收藏', '在详情页点「收藏」，这里就能找到');
    } else if (kind === 'hist') {
      const list = S.history().map((x) => ({ x, m: L.byId(x.key) })).filter((r) => r.m);
      title = '观看历史';
      body = list.length ? `<div class="rows">${list.map(({ x, m }) => `
        <button class="li" data-act="open" data-key="${m.key}">
          <img src="${esc(m.poster)}" loading="lazy" alt="">
          <div class="inf"><b>${esc(m.name)}</b><span>${timeAgo(x.t)}${m.type === 'tv' ? ' · 第' + (x.season || 1) + '季第' + (x.episode || 1) + '集' : ''}</span></div>
          <span class="x">${ICON.right}</span></button>`).join('')}</div>
        <div style="padding:0 16px 20px"><button class="btn-ghost" style="width:100%;justify-content:center" data-act="clearHist">清空历史</button></div>`
        : emptyBox('还没有观看记录', '播过一次就会出现在这里');
    } else if (kind === 'dl') {
      const list = S.downloads().map((x) => L.byId(x.key)).filter(Boolean);
      let files = [];
      const nb = nativeBridge();
      if (nb && nb.offlineList) {
        try { files = JSON.parse(nb.offlineList()) || []; } catch (e) { files = []; }
      }
      const totalBytes = files.reduce((a, b) => a + (Number(b.bytes) || 0), 0);
      title = '下载缓存';
      body = `<div style="padding:16px 16px 0">
          <div class="hint" style="margin:0 0 6px">已真实下载存到手机的是直连片源的片子（m3u8 分片逐个存），不联网也能看。网页线路的片源不归我们控，存不了，只能用下面的片单标记。</div>
        </div>
        <div class="sec-h"><h3>已下载到手机</h3><span class="r">${files.length} 段 · ${mb(totalBytes)}</span></div>
        ${files.length ? `<div class="rows">${files.map((f) => `
          <div class="li">
            <div class="inf"><b>${esc(f.name || f.id)}</b><span>${mb(f.bytes)} · ${f.files || 0} 个分片 · ${timeAgo(f.at)}</span></div>
            <button class="x" data-act="offdl" data-id="${esc(f.id)}">播放</button>
            <button class="x" data-act="deldl" data-id="${esc(f.id)}">删除</button></div>`).join('')}</div>`
          : emptyBox('还没有真实下载', '选一部有直连片源的片，播放页点「缓存本集」')}
        <div class="sec-h"><h3>缓存片单</h3><span class="r">${list.length} 部</span></div>
        ${list.length ? `<div class="rows">${list.map((m) => `
          <div class="li"><img src="${esc(m.poster)}" loading="lazy" alt="">
            <div class="inf"><b>${esc(m.name)}</b><span>${esc(m.year)} · ${typeName(m)} · 片单标记</span></div>
            <button class="x" data-act="undl" data-key="${m.key}">移除</button></div>`).join('')}</div>`
          : emptyBox('缓存片单是空的', '在详情页点「缓存」把想离线看的片存进来')}`;
    } else if (kind === 'fb') {
      const list = S.feedback();
      title = '反馈求片';
      body = `<div class="form">
        <label>想看的片名</label>
        <input id="fbTitle" placeholder="例如：沙丘3 或 某部老片">
        <label>类型</label>
        <select id="fbType"><option value="求片">求片</option><option value="线路坏了">线路坏了</option><option value="功能建议">功能建议</option><option value="其他">其他</option></select>
        <label>补充说明（选填）</label>
        <textarea id="fbNote" placeholder="年份、地区、或者哪条线路点开是什么样"></textarea>
        <button class="go" data-act="sendfb">提交</button>
        <button class="btn-ghost" style="width:100%;justify-content:center;margin-top:10px" data-act="exportfb">导出反馈（给电脑上的 agent 取）</button>
        <div class="hint">提交后先记在这台手机上；导出会在手机的 export 目录写一份 json，插着 USB 时我就能直接取走，汇总成补片待办。</div>
      </div>
      ${list.length ? `<div class="sec-h" style="padding-top:4px"><h3>我的提交</h3><span class="r">${list.length} 条</span></div>
        <div class="rows">${list.map((f) => `
          <div class="li"><div class="inf"><b>${esc(f.title)}</b>
            <span>${esc(f.type)} · ${timeAgo(f.t)} · ${esc(f.status || '待处理')}</span></div>
            <button class="x" data-act="delfb" data-id="${f.id}">删除</button></div>`).join('')}</div>` : ''}`;
    } else if (kind === 'account') {
      const p = S.profile();
      const cur = state.pfEmoji || p.emoji || '🍿';
      title = p.name ? '账号' : '登录';
      const emojis = ['🍿', '🎬', '🐱', '🦊', '🌙', '⚡', '🍜', '🎮'];
      body = `<div class="form">
        <div style="text-align:center;padding:6px 0 14px"><div class="pavatar" style="width:72px;height:72px;font-size:34px;margin:0 auto">${esc(cur)}</div></div>
        <label>昵称</label>
        <input id="pfname" maxlength="14" placeholder="取个名字" value="${esc(p.name || '')}">
        <label>选个头像</label>
        <div class="emojis">${emojis.map((e) => `<button class="emo ${e === cur ? 'on' : ''}" data-act="pfemoji" data-e="${e}">${e}</button>`).join('')}</div>
        <button class="go" data-act="pfsave">${p.name ? '保存' : '登录'}</button>
        ${p.name ? '<button class="btn-ghost" style="width:100%;justify-content:center;margin-top:10px" data-act="pflogout">退出登录</button>' : ''}
        <div class="hint">这是本机账号，不联网、不需要密码。昵称只用来给收藏和观看记录分组，换手机不会同步。真要跨设备同步，得先有一台服务器。</div>
      </div>`;
    } else if (kind === 'set') {
      const c = SET.get();
      title = '播放与网络设置';
      body = `<div class="form">
        <div class="sec-t">播放</div>
        <div class="switch"><div class="t">点播手动换线<span>卡顿只提示；直连先缓冲，网页线路由网页自行控制</span></div></div>
        <div class="switch"><div class="t">自动跳过广告<span>片源里夹带的 20 秒左右贴片，播到就跳过去</span></div>
          <div class="tog ${c.skipAds !== false ? 'on' : ''}" data-act="tog" data-k="skipAds"></div></div>
        <div class="switch"><div class="t">打开时探测线路<span>播放前先测一遍哪条通</span></div>
          <div class="tog ${c.probeOnOpen !== false ? 'on' : ''}" data-act="tog" data-k="probeOnOpen"></div></div>
        <div class="switch"><div class="t">显示动漫专线<span>Videasy，按 AniList ID 播放</span></div>
          <div class="tog ${c.animeLine !== false ? 'on' : ''}" data-act="tog" data-k="animeLine"></div></div>

        <div class="sec-t">片库更新</div>
        <label>config.json 地址</label>
        <input id="setCfgUrl" placeholder="https://…/config.json" value="${esc(c.catalogConfigUrl || '')}">
        <div class="hint" style="margin:-2px 0 10px">留空就用壳子里自带的片库；填对了每次启动会比对版本，有新片自动更新。</div>

        <div class="sec-t">TMDB（采集和详情补全用）</div>
        <label>TMDB API Key（v3）</label>
        <input id="setKey" placeholder="32 位 v3 key" value="${esc(c.tmdbKey || '')}">
        <label>TMDB 代理模板（选填，用 {url} 占位）</label>
        <input id="setProxy" placeholder="例如 http://127.0.0.1:7897/{url}" value="${esc(c.tmdbProxy || '')}">
        <div class="hint" style="margin:-2px 0 10px">国内直连 api.themoviedb.org 通常不通。填了代理，请求会走 <code>{url}</code> 替换后的地址；Clash 本机代理一般填 <code>http://127.0.0.1:7897/{url}</code>。</div>
        <button class="btn-ghost" style="width:100%;justify-content:center" data-act="testtmdb">测试 TMDB 连接</button>

        <button class="go" data-act="saveset" style="margin-top:14px">保存</button>
      </div>`;
    } else if (kind === 'about') {
      title = '关于 LiteFlix';
      body = `<div class="form"><div class="hint" style="font-size:12.5px;line-height:1.9">
        LiteFlix 2.0.0<br>
        片库 <b>${esc(REMOTE.installed().version)}</b> · 共 ${L.all().length} 部<br>
        数据来源：TMDB（元数据与海报）· 苹果CMS 采集接口（播放直链）<br>
        播放：优先直连 HLS（非凡/百度/豪华/光速），匹配不到才退到 13 条网页线路<br>
        下载：直连片源可按分片存到手机，离线能看<br><br>
        本应用不托管视频，也没有广告位和后台账号。直连片源来自公开采集接口，域名会漂移，遇到加载失败就用上面的源或线路换一条。<br><br>
        免责：请只把本应用用于你所在地区允许的内容。
      </div></div>`;
    }

    box.innerHTML = `<div class="sheet-bar"><button class="icon-back" data-act="closePanel">${ICON.back}</button>
      <h2>${esc(title)}</h2></div>${body}`;
    box.classList.add('open');
    box.scrollTop = 0;
  }

  function emptyBox(t, s) {
    return `<div class="empty">${ICON.box}<div style="margin-top:4px">${esc(t)}</div><div style="margin-top:6px;font-size:12px">${esc(s)}</div></div>`;
  }
  function timeAgo(t) {
    const d = Math.floor((Date.now() - (t || 0)) / 1000);
    if (d < 60) return '刚刚';
    if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
    if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
    if (d < 86400 * 30) return Math.floor(d / 86400) + ' 天前';
    return new Date(t).toLocaleDateString('zh-CN');
  }

  /* ---------------- 交互 ---------------- */
  async function checkUpdate(force) {
    const r = await REMOTE.check({ force: !!force });
    if (!force && !r.changed) return r;                    // 启动时的自动检查，没变化就别弹提示
    if (r.skipped) return toast('还没设置片库更新地址（我的 → 设置）');
    toast(r.message || (r.changed ? '片库已更新' : '已是最新'));
    if (r.changed) render();
    return r;
  }

  function onClick(e) {
    const t = e.target.closest('[data-act]');
    if (!t) return;
    const act = t.dataset.act;
    const key = t.dataset.key;
    switch (act) {
      case 'open': openDetail(key); break;
      case 'online': openOnline(Number(t.dataset.i)); break;
      case 'play': {
        if (key) openPlayer(key, t.dataset.line || null);
        break;
      }
      case 'line': {
        const m = state.m;
        const line = LINES.order().find((l) => l.id === t.dataset.id);
        if (m && line) { state.webPicked = true; loadLine(m, line); }
        break;
      }
      case 'nextline': {
        const m = state.m;
        if (!m) break;
        if (state.direct) nextDirect(m, state.direct, { season: state.season, episode: state.episode });
        else switchLine(m, 1);
        break;
      }
      case 'src': switchDirect(t.dataset.id); break;
      case 'webfirst': useWebLines(); break;
      case 'saveOffline': saveOffline(); break;
      case 'cancelDl': {
        const nb = nativeBridge();
        if (nb && nb.dlCancel && state.dlId) nb.dlCancel(state.dlId);
        clearInterval(state.dlTimer); state.dlTimer = null;
        setStatus('', '已取消缓存', '缓存本集', 'saveOffline');
        break;
      }
      case 'q': {
        const hls = state.hls;
        if (!hls) break;
        const lv = Number(t.dataset.l);
        hls.currentLevel = lv;
        $$('#pQ button').forEach((b) => b.classList.toggle('on', b === t));
        break;
      }
      case 'offdl': {
        const nb = nativeBridge();
        let item = null;
        try { item = JSON.parse(nb.offlineList()).find((x) => x.id === t.dataset.id); } catch (e) { /* */ }
        if (item) openOfflinePlayer(item);
        break;
      }
      case 'deldl': {
        const nb = nativeBridge();
        if (nb && nb.deleteOffline) nb.deleteOffline(t.dataset.id);
        openPanel('dl');
        break;
      }
      case 'vodBufferHold': {
        const v=$('#pVideo');
        if(v?.dataset.vodPrefill==='1'&&state.direct&&!state.directFailed&&!v.ended){
          v.dataset.vodBufferHold='1';
          v.pause();
        }
        break;
      }
      case 'vodPlayNow': {
        const v=$('#pVideo');
        if(v?.dataset.vodPrefill==='1'&&state.direct&&!state.directFailed)v.dispatchEvent(new Event('liteflix-vod-play-now'));
        break;
      }
      case 'reload': {
        if(state.vodRecovery?.retry()!==undefined)break;
        const m = state.m;
        if (!m) break;
        const ctx = { season: state.season, episode: state.episode };
        if (state.direct) mountDirect(m, state.direct, ctx, lastDirectPoint(m, ctx));
        else {
          const lines = LINES.order().filter((l) => LINES.urlFor(l, m, ctx));
          const activeWeb = lines.find((l) => l.id === state.lineId);
          if (activeWeb && state.loaded && !state.resumeCarry) loadLine(m, activeWeb);
          else { state.directTried = {}; startDirect(m, ctx, lines); }
        }
        break;
      }
      case 'closePlayer': closePlayer(); break;
      case 'closeDetail': closeDetail(); break;
      case 'closePanel': $('#panel').classList.remove('open'); $('#panel').innerHTML = ''; break;
      case 'hero': state.hero = Number(t.dataset.i); render(); break;
      case 'rail': {
        const r = L.rail(t.dataset.id);
        if (!r) break;
        const box = $('#panel');
        box.innerHTML = `<div class="sheet-bar"><button class="icon-back" data-act="closePanel">${ICON.back}</button>
          <h2>${esc(r.title)}</h2></div><div class="grid3" style="padding:16px">${r.items.map((m) => card(m)).join('')}</div>`;
        box.classList.add('open'); box.scrollTop = 0;
        break;
      }
      case 'dvmode': state.dvMode = t.dataset.v; render(); break;
      case 'year': state.year = t.dataset.y; render(); break;
      case 'rank': state.rankId = t.dataset.id; render(); break;
      case 'fav': {
        const m = L.byId(key);
        const on = S.toggleFavorite(key);
        t.classList.toggle('on', on);
        t.innerHTML = ICON.heart + (on ? '已收藏' : '收藏');
        if (m) toast(on ? '已加入收藏' : '已取消收藏');
        break;
      }
      case 'dl': {
        const on = S.toggleDownload(key);
        t.classList.toggle('on', on);
        t.innerHTML = ICON.down + (on ? '已缓存' : '缓存');
        toast(on ? '已加入缓存片单' : '已从缓存片单移除');
        break;
      }
      case 'undl': S.toggleDownload(key); openPanel('dl'); break;
      case 'fold': {
        const d = $('#ddesc');
        if (d) { d.classList.toggle('fold'); t.textContent = d.classList.contains('fold') ? '展开简介' : '收起简介'; }
        break;
      }
      case 'season': state.season = Number(t.dataset.i); state.episode = 1; openDetail(state.m.key, { season: state.season, episode: 1 }); break;
      case 'ep': state.episode = Number(t.dataset.n); openPlayer(state.m.key, null, { season: state.season, episode: state.episode }); break;
      case 'pep': state.episode = Number(t.dataset.n); {
        const m = state.m;
        if (m) {
          const keepWeb = !state.direct;
          openPlayer(m.key, keepWeb ? state.lineId : null, {
            season: state.season, episode: state.episode, src: keepWeb ? 'web' : 'direct'
          });
        }
        break;
      }
      case 'panel': openPanel(t.dataset.p); break;
      case 'hot': state.q = t.dataset.w; render(); { const i = $('#q'); if (i) i.value = state.q; } break;
      case 'clearq': state.q = ''; render(); break;
      case 'ftype': state.fType = t.dataset.v; render(); break;
      case 'fyear': state.fYear = t.dataset.v; render(); break;
      case 'clearHist': S.clearHistory(); openPanel('hist'); render(); break;
      case 'delfb': S.removeFeedback(t.dataset.id); openPanel('fb'); break;
      case 'sendfb': {
        const title = ($('#fbTitle') || {}).value || '';
        if (!String(title).trim()) return toast('先写片名');
        const fbType = ($('#fbType') || {}).value || '求片';
        const fbNote = ($('#fbNote') || {}).value || '';
        S.addFeedback({ title: String(title).trim(), type: fbType, note: fbNote });
        nativeSave('lf-feedback.json', { at: Date.now(), feedback: S.feedback() });
        const text = ['LiteFlix 反馈', '类型：' + fbType, '片名：' + String(title).trim(),
          fbNote ? '备注：' + fbNote : '', '版本：' + APP_VER].filter(Boolean).join('\n');
        const nat = window.LiteFlixNative;
        if (nat && nat.shareText) {
          try { nat.shareText(text); toast('选个微信或 QQ 发给我就行'); }
          catch (e) { toast('已提交，我会在待办里看到'); }
        } else {
          toast('已提交，我会在待办里看到');
        }
        openPanel('fb');
        break;
      }
      case 'lventry':
        state.liveEntry = t.dataset.g;
        patchLiveDirectory($('#view'), renderLive()); syncLiveRefreshStatus();
        break;
      case 'lvrefresh': refreshLiveDirectory(true); break;
      case 'lvgroup':
        state.liveGroup = t.dataset.g;
        render();
        break;
      case 'live':
        pickPaintedLive(paintedLiveRows, Number(t.dataset.i), false);
        break;
      case 'lclose': closeLive(); break;
      case 'ltoggle': {
        const lp = $('#liveplay');
        if (!lp || !lp.classList.contains('open')) break;
        const sh = $('#lpSheet');
        if (sh && sh.classList.contains('on')) liveSheet(false);
        else liveSheet(true);
        break;
      }
      case 'lplaypause': toggleLivePlayback(); break;
      case 'lsheet': liveSheet(false); break;
      case 'lfs': toggleLiveFull(); break;
      case 'lgroup': state.liveSheetGroup = t.dataset.g; renderLiveSheet(); break;
      case 'lch': {
        pickPaintedLive(paintedLiveSheet, Number(t.dataset.i), true);
        break;
      }
      case 'lretry': {
        const all = liveAll();
        const selected = locateLiveChannel(all, state.liveSelection);
        if (selected < 0) { liveSheet(true); toast('频道已变更，请重新选择'); break; }
        if(state.liveGesture){state.liveGesture();break;}
        if(state.liveRecovery?.retry()===undefined) openLive(selected);
        break;
      }
      case 'lprev': {
        const i = stepStream(locateLiveChannel(liveAll(), state.liveSelection), -1);
        if (i >= 0) openLive(i);
        break;
      }
      case 'lnext': {
        const i = stepStream(locateLiveChannel(liveAll(), state.liveSelection), 1);
        if (i >= 0) openLive(i);
        break;
      }
      case 'lpage': {
        const all = liveAll(), ch = all[locateLiveChannel(all, state.liveSelection)];
        if (ch && ch.page) openExternal(ch.page);
        break;
      }
      case 'exportfb': exportFeedback(); break;
      case 'tog': {
        const k = t.dataset.k;
        const cur = SET.get()[k] !== false;
        SET.set({ [k]: !cur });
        t.classList.toggle('on', !cur);
        break;
      }
      case 'saveset': {
        SET.set({
          catalogConfigUrl: ($('#setCfgUrl') || {}).value.trim(),
          tmdbKey: ($('#setKey') || {}).value.trim(),
          tmdbProxy: ($('#setProxy') || {}).value.trim()
        });
        toast('设置已保存');
        break;
      }
      case 'testtmdb': {
        const c = SET.get();
        const url = SET.tmdbUrl('/configuration');
        toast('正在连 TMDB…');
        fetch(url).then((r) => r.json()).then((j) => {
          toast(j && j.images ? 'TMDB 连接正常' : '能连上，但返回不对：' + JSON.stringify(j).slice(0, 60));
        }).catch((e) => toast('连不上：' + String(e.message || e).slice(0, 50)));
        break;
      }
      case 'update': checkUpdate(true); break;
      case 'appversion': checkApk(false); break;
      case 'getapk': {
        const url = t.dataset.url;
        if (!url) return toast('没有下载地址');
        const nat = window.LiteFlixNative;
        if (nat && nat.installUpdate) {
          const msg = $('#upMsg');
          if (msg) msg.textContent = '正在下载…';
          try { nat.installUpdate(ghFast(url)); } catch (e) { toast('下载失败：' + e.message); }
        } else if (nat && nat.openUrl) {
          nat.openUrl(url);
        } else {
          location.href = url;
        }
        break;
      }
      case 'about': openPanel('about'); break;
      case 'account': openPanel('account'); break;
      case 'pfemoji': state.pfEmoji = t.dataset.e; openPanel('account'); break;
      case 'pfsave': {
        const i = $('#pfname');
        const name = i ? i.value.trim().slice(0, 14) : '';
        S.setProfile({ name, emoji: state.pfEmoji || (S.profile().emoji || '🍿') });
        toast(name ? '已登录：' + name : '已退出登录');
        render();
        openPanel('account');
        break;
      }
      case 'pflogout': {
        S.setProfile({ name: '', emoji: '🍿' });
        state.pfEmoji = '';
        toast('已退出登录，收藏和记录仍在这台手机上');
        render();
        openPanel('account');
        break;
      }
      case 'wipe': {
        if (!confirm('清除收藏、历史、缓存和求片记录？')) break;
        if ($('#player').classList.contains('open')) closePlayer();
        S.clearAll();
        toast('已清除');
        render();
        break;
      }
      default: break;
    }
  }

  document.addEventListener('click', onClick);
  document.addEventListener('input', (e) => {
    if (e.target.id === 'q') {
      state.q = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const i = $('#q');
      if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch {} }
    }
  });

  $('#tabbar').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (b) goTab(b.dataset.tab);
  });
  $('#tbSearch').addEventListener('click', () => goTab('search'));
  $('#tbRefresh').addEventListener('click', () => checkUpdate(true));

  // 安卓返回键：先关播放器 → 详情 → 面板 → 回首页
  global.LFBack = function () {
    if ($('#liveplay') && $('#liveplay').classList.contains('open')) {
      const sh = $('#lpSheet');
      if (sh && sh.classList.contains('on')) { liveSheet(false); return true; }
      closeLive(); return true;
    }
    if ($('#player').classList.contains('open')) { closePlayer(); return true; }
    if ($('#detail').classList.contains('open')) { closeDetail(); return true; }
    if ($('#panel').classList.contains('open')) { $('#panel').classList.remove('open'); $('#panel').innerHTML = ''; return true; }
    if (state.tab !== 'home') { goTab('home'); return true; }
    return false;
  };


  /* ---------------- 直播 ---------------- */
  // Catalogue refresh can reorder, remove or rename rows while the player / picker is open.
  let paintedLiveRows = [], paintedLiveSheet = [];
  function liveKeyOf(c) {
    return c && JSON.stringify([c.group, c.fullName || c.name]);
  }
  function locateLiveChannel(all, previous) {
    if (!previous) return -1;
    const key = liveKeyOf(previous), candidates = [];
    all.forEach((ch,i) => { if (liveKeyOf(ch) === key) candidates.push(i); });
    if (candidates.length === 1) return candidates[0];
    const match = candidates.filter(i => (all[i].url || '') === (previous.url || '') && (all[i].page || '') === (previous.page || ''));
    return match.length === 1 ? match[0] : -1;
  }
  window.addEventListener('liteflix-cctv-direct',event=>{
    const index=liveAll().findIndex(ch=>ch.dynamic && ch.dynamic===event.detail);
    if(index>=0)openLive(index,'direct');
  });

  function pickPaintedLive(rows, index, sheet) {
    const all = liveAll(), selected = locateLiveChannel(all, rows[index]);
    if (selected < 0) { if (sheet) renderLiveSheet(); toast('频道清单已更新，请重新选择'); return; }
    if (sheet && (all[selected].url || all[selected].dynamic)) liveSheet(false);
    openLive(selected);
  }
  function liveAll() {
    const api=window.LiteFlixLive;
    return (api?.list() || []).map(ch=>{
      const dynamic=!ch.url && api.cctvId?.(ch);
      return dynamic ? {...ch,dynamic} : ch;
    });
  }

  // A delayed catalogue response must not throw away a focused card or reset #view scroll.
  function patchLiveDirectory(view, html) {
    if (html === liveDirectoryMarkup) return false;
    const active = document.activeElement;
    const owner = active && view.contains(active) ? active.dataset : null;
    const scroll = view.scrollTop, top = window.scrollY, left = window.scrollX;
    view.innerHTML = html;
    liveDirectoryMarkup = html;
    if (owner && (owner.act === 'live' || owner.act === 'lvgroup' || owner.act === 'lvrefresh' || owner.act === 'lventry')) {
      const next = Array.from(view.querySelectorAll('button[data-act]')).find(b =>
        b.dataset.act === owner.act && (owner.act === 'live'
          ? b.dataset.channelKey === owner.channelKey : b.dataset.g === owner.g));
      (next || view.querySelector('.lv-groups button.on'))?.focus({ preventScroll: true });
    }
    view.scrollTop = scroll;
    if (window.scrollY !== top || window.scrollX !== left) window.scrollTo({ top, left, behavior: 'instant' });
    return true;
  }

  let liveDirectoryJob = null, liveRefreshState = '';
  function liveRefreshText(result, manual) {
    if (!result?.ok) return manual ? '刷新失败，仍可使用当前清单' : '未能更新，显示当前清单';
    return result.cached ? '已读取本机清单' : '频道清单已更新';
  }
  function syncLiveRefreshStatus() {
    const label = $('#lvRefreshText'), btn = $('#lvRefreshButton');
    if (label) label.textContent = liveDirectoryJob ? '正在更新清单…' : liveRefreshState;
    if (btn) {
      btn.setAttribute('aria-disabled', String(!!liveDirectoryJob));
      btn.setAttribute('aria-busy', String(!!liveDirectoryJob));
    }
  }
  function refreshLiveDirectory(force) {
    if (!window.LiteFlixLive) return;
    if (liveDirectoryJob) return liveDirectoryJob;
    const before = liveAll().length;
    liveDirectoryJob = window.LiteFlixLive.refresh(force).then(r => {
      liveRefreshState = liveRefreshText(r, force);
      if (!r?.ok || state.tab !== 'live') return;
      patchLiveDirectory($('#view'), renderLive());
      if ($('#lpSheet')?.classList.contains('on') &&
          liveGroupView(liveAll(), state.liveSheetGroup).cur !== state.liveSheetGroup) renderLiveSheet();
      if (!force && !r.cached && r.n && r.n !== before) toast('直播频道已更新：' + r.n + ' 个');
    }).catch(() => { liveRefreshState = liveRefreshText(null, force); }).finally(() => {
      liveDirectoryJob = null;
      if (state.tab === 'live') syncLiveRefreshStatus();
    });
    syncLiveRefreshStatus();
    return liveDirectoryJob;
  }
  function liveGroupView(all, requested) {
    const groups = [...new Set(['全部', ...all.map(c => c.group)])];
    const cur = groups.includes(requested) ? requested : '全部';
    return { groups, cur, rows: cur === '全部' ? all : all.filter(c => c.group === cur) };
  }
  function liveEntryView(groupRows, requested) {
    const key = requested === 'direct' || requested === 'page' ? requested : 'all';
    const direct = groupRows.filter(c => c.url || c.dynamic);
    const page = groupRows.filter(c => !c.url && !c.dynamic && c.page);
    return { key, counts: { all: groupRows.length, direct: direct.length, page: page.length },
      rows: key === 'direct' ? direct : key === 'page' ? page : groupRows };
  }
  function renderLive() {
    const all = liveAll();
    paintedLiveRows = all;
    const { groups, cur, rows } = liveGroupView(all, state.liveGroup);
    state.liveGroup = cur;
    const entries = liveEntryView(rows, state.liveEntry);
    const empty = entries.key === 'direct' ? '本分类没有站内线路，可改选「全部入口」' :
      entries.key === 'page' ? '本分类没有仅官网的频道' : '这个分类还没有频道';
    return `
      <div class="lv-head"><h2>直播</h2><span class="sub">${all.length} 个频道</span><button type="button" id="lvRefreshButton" class="lv-refresh" data-act="lvrefresh">刷新清单</button></div>
      <div class="lv-refresh-status" id="lvRefreshText" role="status"></div>
      <div class="lv-groups">${groups.map((g) => `<button data-act="lvgroup" data-g="${esc(g)}" class="${g === cur ? 'on' : ''}">${esc(g)}</button>`).join('')}</div>
      <div class="lv-entry" role="group" aria-label="直播入口类型">${[['all','全部入口'],['direct','站内线路'],['page','仅官网']].map(([k,label]) =>
        `<button type="button" data-act="lventry" data-g="${k}" aria-pressed="${entries.key === k}">${label} · ${entries.counts[k]}</button>`).join('')}</div>
      <div class="lv-grid">${entries.rows.map((c, i) => `<button class="lv-card live" data-act="live" data-i="${all.indexOf(c)}" data-channel-key="${esc(JSON.stringify([c.group,c.name]))}">
        <b>${esc(c.name)}</b><span>${esc(c.group)} · ${c.dynamic ? '央视实时' : c.url ? '站内线路' : '仅官网'}</span></button>`).join('') || '<div class="empty">' + empty + '</div>'}</div>`;
  }

  // 直播播放器外壳：视频铺满整屏（横屏不裁切），控件是浮层，底部是换台面板
  const ICO_SHRINK = '<svg viewBox="0 0 24 24" fill="none" stroke-width="2.1"><path d="M9.5 3.5V9H4M14.5 20.5V15H20M14.5 3.5V9H20M9.5 20.5V15H4"/></svg>';

  function buildLiveShell() {
    let box = $('#liveplay');
    if (!box) {
      box = document.createElement('div');
      box.id = 'liveplay';
      document.body.appendChild(box);
    }
    if (box.dataset.built === '1') return box;
    box.dataset.built = '1';
    box.innerHTML = `
      <div class="lp-stage"><video id="lvVideo" playsinline autoplay></video></div>
      <div class="dp-tap-prompt lp-tap-prompt" id="lpTapHint" role="status" hidden></div>
      <div class="lp-recovery" id="lpWait" role="status" hidden><span></span><button data-act="lretry">立即重试</button></div>
      <div class="lp-ui" id="lpUi" inert aria-hidden="true">
        <div class="lp-head">
          <button class="icon-back" data-act="lclose" aria-label="退出直播">${ICON.back}</button>
          <div class="ttl"><span id="lpName">直播</span><small id="lpMeta">正在连接…</small></div>
          <button class="lp-btn" id="lpFs" data-act="lfs" aria-label="全屏">${ICO_FULL}</button>
        </div>
        <div class="lp-foot">
          <button type="button" id="lpPlayPause" data-act="lplaypause">暂停</button>
          <button type="button" data-act="ltoggle">频道</button>
          <button data-act="lprev">上一个</button>
          <button data-act="lretry">重试</button>
          <button data-act="lnext">下一个</button>
          <button data-act="lpage" id="lpPage" style="display:none">官网</button>
        </div>
      </div>
      <div class="lp-sheet" id="lpSheet">
        <div class="sh-head"><b>换台</b><span id="lpCount"></span>
          <button data-act="lsheet" aria-label="收起换台">✕</button></div>
        <div class="lv-groups" id="lpGroups"></div>
        <div class="lv-grid" id="lpGrid"></div>
      </div>`;
    state.liveCancelGesture=mountLiveGestures($('.lp-stage',box),box);
    return box;
  }

  function mountLiveGestures(stage,box){
    let press=null,first=null,timer=null;
    function cancel(){clearTimeout(timer);timer=null;first=null;press=null;}
    function single(){
      clearTimeout(timer);timer=null;first=null;
      if(box.classList.contains('open'))liveUi(!$('#lpUi').classList.contains('on'),true);
    }
    stage.addEventListener('pointerdown',e=>{
      if(!box.classList.contains('open'))return;
      if(e.isPrimary===false){cancel();return;}
      if(e.button!==0)return;
      clearTimeout(state.lpUiTimer);
      press={id:e.pointerId,x:e.clientX,y:e.clientY,time:performance.now(),sheet:!!$('#lpSheet')?.classList.contains('on')};
      try{stage.setPointerCapture(e.pointerId);}catch(_){}
    });
    stage.addEventListener('pointermove',e=>{
      if(press?.id!==e.pointerId)return;
      if(Math.abs(e.clientX-press.x)>=12||Math.abs(e.clientY-press.y)>=12){
        cancel();
        if($('#lpUi').classList.contains('on'))liveUi(true,true);
      }
    });
    stage.addEventListener('pointerup',e=>{
      const hit=press;press=null;
      if(hit?.id!==e.pointerId)return;
      if(performance.now()-hit.time>=500||Math.abs(e.clientX-hit.x)>=12||Math.abs(e.clientY-hit.y)>=12){
        cancel();if($('#lpUi').classList.contains('on'))liveUi(true,true);return;
      }
      if(hit.sheet){cancel();liveSheet(false);return;}
      if(first&&e.pointerType===first.type&&performance.now()-first.time<=280&&Math.hypot(e.clientX-first.x,e.clientY-first.y)<=26){
        cancel();toggleLivePlayback();return;
      }
      if(first)single();
      first={x:e.clientX,y:e.clientY,type:e.pointerType,time:performance.now()};
      timer=setTimeout(single,280);
    });
    for(const type of ['pointercancel','lostpointercapture'])stage.addEventListener(type,e=>{
      // Normal implicit release after a completed tap must not cancel its pending single tap.
      if(press?.id===e.pointerId){cancel();if($('#lpUi').classList.contains('on'))liveUi(true,true);}
    });
    return cancel;
  }

  function clearLiveTapHint(){
    clearTimeout(state.liveHintTimer);state.liveHintTimer=null;
    const hint=$('#lpTapHint');if(hint){hint.hidden=true;hint.textContent='';}
  }
  function showLiveTapHint(text){
    clearLiveTapHint();
    const hint=$('#lpTapHint');if(!hint)return;
    hint.textContent=text;hint.hidden=false;
    state.liveHintTimer=setTimeout(clearLiveTapHint,900);
  }
  function liveCanPause(v, playback) {
    if (!v || playback.liveUserPaused) return false;
    return !v.paused || (!playback.liveGesture && ['connecting','waiting','retry'].includes(playback.liveStage));
  }
  function syncLivePlayButton(){
    const btn=$('#lpPlayPause'), v=$('#lvVideo');
    if(btn&&v){const can=liveCanPause(v,state);btn.textContent=can?'暂停':'播放';btn.setAttribute('aria-label',can?'暂停直播':'播放直播');}
  }
  function toggleLivePlayback(){
    if(!$('#liveplay')?.classList.contains('open'))return;
    state.liveCancelGesture?.();
    const v=$('#lvVideo'), flow=state.liveRecovery;
    if(!v||!flow)return;
    liveUi(true,true);
    if(liveCanPause(v,state)){
      state.liveUserPaused=true;flow.hold();v.pause();setLiveStage('paused');
      syncLivePlayButton();liveUi(true,false);syncLiveBars();showLiveTapHint('已暂停');
      return;
    }
    state.liveUserPaused=false;setLiveStage('connecting');flow.release();
    if($('#lvVideo')!==v)return; // a pending fatal caused mount of a new attempt
    if(state.liveGesture){state.liveGesture();return;}
    if(!v.currentSrc&&!v.src){flow.retry();return;}
    v.play().then(()=>{
      if($('#lvVideo')===v&&state.liveRecovery===flow&&!v.paused){showLiveTapHint('继续播放');liveUi(true,true);}
    }).catch(()=>{if($('#lvVideo')===v)liveUi(true,false);});
  }

  // 控件浮层：画面单点显隐，双点暂停/播放；暂停时保留已经显示的控件。
  function liveUi(show, autoHide) {
    const ui = $('#lpUi');
    if (!ui) return;
    clearTimeout(state.lpUiTimer);
    ui.classList.toggle('on', !!show);
    ui.inert=!show;
    ui.setAttribute('aria-hidden',String(!show));
    if(show&&autoHide!==false&&!state.liveUserPaused) {
      state.lpUiTimer=setTimeout(()=>{
        if(!state.liveUserPaused&&!$('#lpSheet')?.classList.contains('on'))liveUi(false,false);
      },3200);
    }
  }

  function liveSheet(open) {
    state.liveCancelGesture?.();
    const sh = $('#lpSheet');
    if (!sh) return;
    const want = open === undefined ? !sh.classList.contains('on') : !!open;
    if (want) renderLiveSheet();
    sh.classList.toggle('on', want);
    if (want) liveUi(true, false);
    else liveUi(true,true);
  }

  function liveStageLabel(stage) {
    return ({playing:'正在播',paused:'已暂停',waiting:'缓冲中',retry:'等待重试',ended:'已结束',error:'播放失败'})[stage] || '正在连接';
  }
  function setLiveStage(stage) {
    if (state.liveUserPaused && ['playing','waiting','connecting'].includes(stage)) return;
    state.liveStage = stage;
    syncLivePlayButton();
    const badge = $('#lpGrid button.cur span');
    if (badge) badge.textContent = liveStageLabel(stage);
  }
  function renderLiveSheet() {
    const all = liveAll();
    paintedLiveSheet = all;
    const selected = locateLiveChannel(all, state.liveSelection);
    const { groups, cur, rows } = liveGroupView(all, state.liveSheetGroup);
    state.liveSheetGroup = cur;
    const gb = $('#lpGroups');
    const grid = $('#lpGrid');
    const cnt = $('#lpCount');
    if (cnt) cnt.textContent = all.length + ' 个频道';
    if (gb) gb.innerHTML = groups.map((g) => `<button data-act="lgroup" data-g="${esc(g)}" class="${g === cur ? 'on' : ''}">${esc(g)}</button>`).join('');
    if (grid) {
      grid.innerHTML = rows.map((c) => {
        const i = all.indexOf(c);
        const on = i === selected;
        return `<button class="lv-card live${on ? ' cur' : ''}" data-act="lch" data-i="${i}">
          <b>${esc(c.name)}</b><span>${on ? liveStageLabel(state.liveStage) : esc(c.group) + (c.url || c.dynamic ? '' : ' · 仅官网')}</span></button>`;
      }).join('') || '<div class="empty">这个分类还没有频道</div>';
    }
  }

  // PAGE records have no in-app media URL. Opening the channel never navigates away.
  function showLiveOfficialPage(ch) {
    if (!/^https:\/\//i.test(String(ch.page || ''))) {
      toast('暂无站内直播源'); return;
    }
    let dlg = $('#liveOfficialNotice');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'liveOfficialNotice';
      dlg.setAttribute('aria-labelledby','liveOfficialTitle');
      dlg.setAttribute('aria-describedby','liveOfficialDesc');
      dlg.innerHTML = '<h2 id="liveOfficialTitle"></h2><p id="liveOfficialDesc">暂无可用的站内直播源。可以留在直播列表，或手动打开官网。</p><div class="live-official-actions"><button type="button" autofocus>留在直播</button><button type="button">浏览器打开官网</button></div>';
      document.body.appendChild(dlg);
    }
    if (typeof dlg.showModal !== 'function') {
      toast('暂无站内直播源'); return;
    }
    dlg.querySelector('h2').textContent = ch.name + ' · 仅官网';
    const [stay, go] = dlg.querySelectorAll('button');
    stay.onclick = () => dlg.close();
    go.onclick = () => { dlg.close(); openExternal(ch.page); };
    if (!dlg.open) dlg.showModal();
  }

  function openExternal(url) {
    if (!/^https:\/\//i.test(String(url || ''))) return;
    const n = window.LiteFlixNative;
    if (n && n.openLivePage) {
      try { n.openLivePage(url); toast('已用浏览器打开官网直播'); return; } catch (e) { /* 没装浏览器就走下面 */ }
    }
    try { window.open(url, '_blank'); } catch (e) { /* */ }
  }

  function openLive(i) {
    const all = liveAll();
    if (!all[i]) return;
    if (all[i].dynamic && arguments[1] !== 'direct' && window.LiteFlixNative?.playOfficialCctv) {
      if(state.liveRecovery) closeLive();
      window.LiteFlixNative.playOfficialCctv(all[i].dynamic);
      return;
    }
    if (!all[i].url && !all[i].dynamic) { showLiveOfficialPage(all[i]); return; }
    const box = buildLiveShell();
    stopLiveRecovery();
    box.classList.add('open');
    const choices = liveRouteChoices(all, i);
    const lastUrls=new Map();
    const official=()=>{
      const id=all[i].dynamic;
      if(!id || !window.LiteFlixNative?.playOfficialCctv || state.liveRecovery!==flow)return false;
      closeLive();
      window.LiteFlixNative.playOfficialCctv(id);
      return true;
    };
    if(!choices.length)return;
    const flow=RECOVERY.create({mode:'live',events:window,onMetric:x=>playbackMetric('live',x),
      onStart:({token,line})=>{
        if(state.liveRecovery!==flow||!box.classList.contains('open'))return;
        renderLiveChannel(line.index,line.channel);
        const resolver=window.LiteFlixLive?.resolveRoute;
        if(!resolver)return playLive(line.channel.url,flow,token);
        setLiveWaiting('正在获取直播地址…');
        return resolver(line.channel,lastUrls.get(line.key)).then(url=>{
          if(state.liveRecovery!==flow||!flow.current(token)||!box.classList.contains('open'))return;
          if(!url)return official() || flow.fail(token,'fatal');
          if(line.channel.dynamic && lastUrls.get(line.key)===url && official())return;
          lastUrls.set(line.key,url);
          playLive(url,flow,token,!!line.channel.dynamic);
          if(line.channel.dynamic){
            const video=$('#lvVideo');
            // A moving audio clock is not proof of a decoded video stream.
            // Require two bad frame windows or three unhealthy ones on the same player.
            let last=null, sparse=0, unhealthy=0;
            const schedule=()=>{state.liveFrameTimer=setTimeout(check,4000);};
            const check=()=>{
              if(!video||state.liveRecovery!==flow||!flow.current(token)||video!==$('#lvVideo'))return;
              if(state.liveUserPaused||state.liveGesture||document.hidden||window.navigator?.onLine===false){
                last=null;sparse=unhealthy=0;schedule();return;
              }
              const quality=video.getVideoPlaybackQuality?.();
              const frames=Number.isFinite(quality?.totalVideoFrames)
                ? quality.totalVideoFrames-(quality.droppedVideoFrames||0) : video.webkitDecodedFrameCount;
              const t=video.currentTime;
              const dt=last ? t-last.t : 0;
              const df=last ? frames-last.frames : 0;
              if(last && (dt<0 || df<0)){
                sparse=unhealthy=0;
              }else{
                const low=dt>=0.2 && df>=0 && df<dt*8;
                unhealthy=last && (dt<0.2 || low) ? unhealthy+1 : 0;
                sparse=last && low ? sparse+1 : 0;
              }
              last={t,frames};
              if(sparse>=2 && window.LiteFlixNative?.playOfficialCctv){
                window.LiteFlixLive?.noteSparse?.(line.channel,url);
              }
              if((sparse>=2 || unhealthy>=3 || video.ended) && official())return;
              schedule();
            };
            schedule();
          }
        });
      },
      onAbandon:destroyLive,
      onWait:({kind,delay})=>{
        if(state.liveRecovery!==flow||!box.classList.contains('open'))return;
        const text=kind==='same-channel'?'直播中断，将重试当前台':'本频道暂无可用线路，将继续重试；也可手动换台';
        setLiveStage('retry');
        setLiveWaiting(text+'（'+Math.round(delay/1000)+' 秒）');
      }
    });
    state.liveRecovery=flow;flow.choose(choices,choices[0],{manual:true});
    liveUi(true, true);
    syncLiveBars();
  }

  // The next station in the guide is not an alternate route for the current programme.
  // With no canonical ID in live.json, require the same official page, group and display name.
  function liveRouteChoices(all, index) {
    const selected = all[index], choices = [], seen = new Set();
    if (selected?.dynamic) return [{key:'live:'+index, kind:'live', index, channel:selected}];
    if (!selected?.url) return choices;
    for (let offset = 0; offset < all.length; offset++) {
      const i = (index + offset) % all.length, channel = all[i];
      if (!channel?.url || seen.has(channel.url)) continue;
      if (offset && !(selected.page && selected.page === channel.page &&
          selected.group === channel.group && (selected.fullName || selected.name) === (channel.fullName || channel.name))) continue;
      seen.add(channel.url);
      choices.push({ key: 'live:' + i, kind: 'live', index: i, channel });
    }
    return choices;
  }

  // 用户主动按上下台时，跳过仅官网的条目。
  function stepStream(i, dir) {
    const all = liveAll();
    if (i < 0) { liveSheet(true); toast('频道已变更，请重新选择'); return -1; }
    for (let k = 1; k <= all.length; k++) {
      const j = (i + dir * k + all.length * k) % all.length;
      if (all[j] && (all[j].url || all[j].dynamic)) return j;
    }
    return -1;
  }

  // 横屏就算全屏：状态栏、导航栏一起藏，转回竖屏还回去。
  // 手动转屏和按「全屏键」走同一条溜（用户 2026-12-13 提：横屏还看得见状态栏）
  function syncLiveBars() {
    const lp = $('#liveplay');
    const pl = $('#player');
    const liveOpen = !!(lp && lp.classList.contains('open'));
    const playOpen = !!(pl && pl.classList.contains('open'));
    const pv = pl ? $('video', pl) : null;
    const land = window.innerWidth > window.innerHeight;
    // 直播和点播播放器共用一个开关：横屏把状态栏、导航栏全藏起来；
    // 点画面暂停时把栏放出来（用户要看时间/电量），继续播再藏回去
    const want = land && ((liveOpen&&!state.liveUserPaused) || (playOpen && !(pv && pv.paused)));
    const btn = $('#lpFs');
    if (btn) btn.innerHTML = land ? ICO_SHRINK : ICO_FULL;
    if (want === state.liveBars) return;
    state.liveBars = want;
    const n = window.LiteFlixNative;
    if (n && n.setImmersive) { try { n.setImmersive(want ? 'on' : 'off'); } catch (e) { /* */ } }
  }

  function renderLiveChannel(i,ch) {
    state.liveSelection = ch;
    setLiveStage('connecting');
    const n = $('#lpName');
    const m = $('#lpMeta');
    if (n) n.textContent = ch.name;
    if (m) m.textContent = ch.group + ' · 直连 · 双击暂停/播放';
    const pb = $('#lpPage');
    if (pb) pb.style.display = ch.page ? '' : 'none';
    renderLiveSheet();
  }

  function setLiveWaiting(text){
    const box=$('#lpWait');if(!box)return;
    box.hidden=!text;$('span',box).textContent=text||'';
  }
  function stopLiveRecovery(){
    const flow=state.liveRecovery;state.liveRecovery=null;flow?.close();
  }

  // 全屏键：竖屏 → 锁横屏，横屏 → 回竖屏；系统栏由 syncLiveBars 跟转屏结果自动收放
  function toggleLiveFull() {
    const land = window.innerWidth > window.innerHeight;
    const n = window.LiteFlixNative;
    if (n && n.setOrientation) { try { n.setOrientation(land ? 'portrait' : 'landscape'); } catch (e) { /* */ } }
    // 面板和控件一起收起来，屏幕上只留画面
    const sh = $('#lpSheet');
    if (sh) sh.classList.remove('on');
    liveUi(false);
  }

  // http 明文源走安卓壳里的本地代理（https 同源转发，m3u8 里的分片地址由壳改写）；https 原样用。
  function throughProxy(url) {
    const s = String(url || '');
    if (!/^http:\/\//i.test(s)) return s;
    return 'https://appassets.androidplatform.net/__proxy?u=' + encodeURIComponent(s);
  }

  function proxyUrl(url) {
    return 'https://appassets.androidplatform.net/__proxy?u=' + encodeURIComponent(url);
  }
  function hlsErrorUrl(data) { return data?.context?.url || data?.response?.url || ''; }
  function isZeroStatusManifestError(data) {
    return data?.type === window.Hls?.ErrorTypes?.NETWORK_ERROR && data?.details === 'manifestLoadError' && data?.response?.code === 0;
  }
  function shouldRetryHttpsManifest(url, data) {
    if (!isZeroStatusManifestError(data)) return false;
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && !['appassets.androidplatform.net','localhost','127.0.0.1','[::1]'].includes(u.hostname.toLowerCase()) &&
        (!hlsErrorUrl(data) || hlsErrorUrl(data) === url);
    } catch (_) { return false; }
  }

  function playLive(url,flow,token,preferNative=false){
    const old=$('#lvVideo');if(!old)return;
    const v=old.cloneNode(false);old.replaceWith(v);syncLivePlayButton();
    const current=()=>state.liveRecovery===flow&&flow.current(token)&&$('#lvVideo')===v;
    // Keep the overlay in step with observed transport/media stages. A parsed list is not a frame.
    let step=0,hadPicture=false;
    const stepText=['正在连接直播…','已收到播放清单，正在获取画面…','已收到媒体数据，正在等待画面…'];
    const advance=n=>{
      if(!current()||state.liveUserPaused||state.liveGesture||hadPicture)return;
      step=Math.max(step,n);setLiveWaiting(stepText[step]);
    };
    advance(0);
    v.addEventListener('loadedmetadata',()=>advance(2));
    const play=()=>{
      if(!current()||state.liveUserPaused)return;
      v.play().catch(e=>{
        if(current()&&e?.name==='NotAllowedError'){
          flow.disarm(token);
          state.liveGesture=()=>{state.liveGesture=null;flow.arm(token);play();};
          syncLivePlayButton();setLiveWaiting('浏览器暂停了自动播放，请点重试');
        }
      });
    };
    v.addEventListener('play',()=>{if(current()){syncLivePlayButton();syncLiveBars();}});
    v.addEventListener('pause',()=>{if(current()){setLiveStage('paused');syncLivePlayButton();syncLiveBars();}});
    v.addEventListener('waiting',()=>{
      if(!current()||state.liveUserPaused||state.liveGesture)return;
      setLiveStage('waiting');
      setLiveWaiting(hadPicture?'直播缓冲中，正在恢复当前频道…':step===0?'正在等待直播数据…':stepText[step]);
    });
    flow.arm(token);
    observePlayback(v,current,event=>{
      if(event==='playing'){setLiveStage('playing');hadPicture=true;flow.progressed(token);setLiveWaiting('');}
      else if(event==='ended')setLiveStage('ended');
      else if(event==='error'){setLiveStage('error');flow.fail(token,'fatal');}
    });
    const nativeHls=preferNative && v.canPlayType?.('application/vnd.apple.mpegurl');
    if(nativeHls || !(window.Hls&&window.Hls.isSupported())){v.src=throughProxy(url);play();return;}
    const hls=new window.Hls({maxBufferLength:12,liveSyncDurationCount:3});
    state.liveHls=hls;
    let proxyRetried=false,proxyManifestParsed=false,proxyUnknownGraceUntil=0,proxyUnknownErrorTimer=null;
    state.liveProxyRetryCleanup=()=>{clearTimeout(proxyUnknownErrorTimer);proxyUnknownErrorTimer=null;};
    hls.on(window.Hls.Events.ERROR,(_,data)=>{
      if(!current()||!data?.fatal)return;
      if(proxyRetried&&hlsErrorUrl(data)===url)return;
      if(proxyRetried&&!hlsErrorUrl(data)&&isZeroStatusManifestError(data)){
        if(proxyManifestParsed&&Date.now()<=proxyUnknownGraceUntil)return;
        if(!proxyManifestParsed&&!proxyUnknownErrorTimer){
          proxyUnknownErrorTimer=setTimeout(()=>{proxyUnknownErrorTimer=null;if(current()&&!proxyManifestParsed)flow.fail(token,'fatal');},25000);
        }
        if(!proxyManifestParsed)return;
      }
      if(!proxyRetried&&shouldRetryHttpsManifest(url,data)){
        proxyRetried=true;hls.loadSource(proxyUrl(url));return;
      }
      flow.fail(token,'fatal');
    });
    hls.on(window.Hls.Events.MANIFEST_PARSED,()=>{if(!current())return;if(proxyRetried){proxyManifestParsed=true;clearTimeout(proxyUnknownErrorTimer);proxyUnknownErrorTimer=null;proxyUnknownGraceUntil=Date.now()+2000;}advance(1);play();});
    hls.on(window.Hls.Events.FRAG_BUFFERED,()=>advance(2));
    hls.loadSource(throughProxy(url));hls.attachMedia(v);
  }

  function destroyLive(){
    clearTimeout(state.liveFrameTimer);
    state.liveProxyRetryCleanup?.();state.liveProxyRetryCleanup=null;
    state.liveGesture=null;
    state.liveUserPaused=false;
    state.liveCancelGesture?.();
    clearLiveTapHint();
    const hls=state.liveHls;state.liveHls=null;
    if(hls){try{hls.destroy();}catch(_){}}
    const v=$('#lvVideo');
    if(v){try{v.pause();v.removeAttribute('src');v.load();}catch(_){}}
  }

  function closeLive() {
    stopLiveRecovery();
    destroyLive();
    setLiveWaiting('');
    clearTimeout(state.lpUiTimer);
    state.liveSelection = null;
    state.liveStage = null;
    const sh = $('#lpSheet');
    if (sh) sh.classList.remove('on');
    liveUi(false,false);
    const box = $('#liveplay');
    if (box) box.classList.remove('open');
    // 退出直播无条件还原：方向交回系统、系统栏回来
    const n = window.LiteFlixNative;
    if (n && n.setOrientation) { try { n.setOrientation('free'); } catch (e) { /* */ } }
    if (state.liveBars) {
      state.liveBars = false;
      if (n && n.setImmersive) { try { n.setImmersive('off'); } catch (e) { /* */ } }
    }
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    REMOTE.boot();
    render();
    // 转屏后重新决定要不要藏系统栏（直播 / 点播播放器都算）
    window.addEventListener('resize', () => syncLiveBars());
    setTimeout(() => checkUpdate(false).catch(() => {}), 1200);
    setTimeout(() => checkApk(true).catch(() => {}), 4500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
