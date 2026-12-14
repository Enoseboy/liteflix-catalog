'use strict';
/*
 * library.js — LiteFlix v1.9 数据层
 *
 * catalog-data.js 里的紧凑元组：[类型, TMDB id, 标题, 日期, 海报, 评分, 简介, 剧照, 地区, 季集备注]
 *   季集备注：'40' = 第1季40集；'12,8' = 第1季12集、第2季8集（最多 12 季）
 *
 * 这一层只做「把元组变成界面认识的对象」和「按年份/日期/关键词取片子」，
 * 不碰 DOM，方便 node 里直接跑测试。
 */
(function (global) {
  // image.tmdb.org 在国内被污染，images.tmdb.org 是同一图床、国内能通
  const IMG = 'https://images.tmdb.org/t/p/';
  const cache = new Map();

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return ymd(new Date()); }
  function daysAgo(n) { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); }

  function data() {
    const d = global.liteflixCatalog;
    return d && d.items && Object.keys(d.items).length ? d : null;
  }
  function version() { const d = data(); return (d && d.version) || '0'; }

  // 元组 → 界面对象
  function media(key) {
    const d = data();
    if (!d) return null;
    const hit = cache.get(key);
    if (hit) return hit;
    const t = d.items[key];
    if (!Array.isArray(t) || t.length < 5) return null;
    const [type, id, title, date, poster, rating, overview, backdrop, country, seasons] = t;
    const obj = {
      key,
      id: key,
      tmdb: String(id),
      type,
      name: title,
      date: date || '',
      year: date ? String(date).slice(0, 4) : '',
      rating: Number(rating) || 0,
      summary: overview || '',
      country: country || '',
      seasons: parseSeasons(seasons),
      // 列表用 w185：一张约 10KB，滚一屏 90 张也扛得住；大图才用 w342/w500
      poster: poster ? IMG + 'w185' + poster : '',
      posterBig: poster ? IMG + 'w342' + poster : '',
      backdrop: backdrop ? IMG + 'w500' + backdrop : (poster ? IMG + 'w342' + poster : ''),
      backdropSmall: backdrop ? IMG + 'w342' + backdrop : ''
    };
    cache.set(key, obj);
    return obj;
  }

  function parseSeasons(spec) {
    if (!spec) return [];
    return String(spec).split(',').map((x) => Math.max(0, parseInt(x, 10) || 0)).filter((x) => x > 0);
  }

  function byId(key) { return media(key); }

  function rails() {
    const d = data();
    if (!d) return [];
    return (d.rails || []).map((r) => ({
      id: r.id,
      title: r.title,
      items: (r.ids || []).map(media).filter(Boolean)
    }));
  }
  function rail(id) { return rails().find((r) => r.id === id) || null; }

  function rankings() {
    const d = data();
    if (!d) return [];
    return (d.rankings || []).map((r) => ({
      id: r.id,
      title: r.title,
      items: (r.ids || []).map(media).filter(Boolean)
    }));
  }

  // 全部条目（去重后按日期倒序，没有日期的排最后）
  function all() {
    const d = data();
    if (!d) return [];
    if (all.cache && all.cacheVersion === version()) return all.cache;
    const list = (d.calendar && d.calendar.length ? d.calendar : Object.keys(d.items))
      .map(media).filter(Boolean);
    all.cache = list;
    all.cacheVersion = version();
    return list;
  }

  // 上映表可选年份：今年往前 12 年，再补上更早但有 5 部以上片源的年份
  function years() {
    const count = new Map();
    for (const m of all()) if (m.year) count.set(m.year, (count.get(m.year) || 0) + 1);
    const now = new Date().getFullYear();
    const out = [];
    for (let y = now + 1; y >= now - 11; y--) out.push(String(y));
    const older = Array.from(count.keys()).sort().reverse()
      .filter((y) => Number(y) < now - 11 && Number(y) > 1900 && count.get(y) >= 10);
    for (const y of older) {
      if (out.length >= 24) break;
      out.push(y);
    }
    return { soon: true, years: out, count };
  }

  // 上映表：'soon' = 今天以后；'2025' = 该年
  function calendar(year) {
    const t = today();
    const list = all();
    let items;
    if (year === 'soon') items = list.filter((m) => m.date > t);
    else items = list.filter((m) => m.date && m.date.slice(0, 4) === String(year));
    const desc = year !== 'soon';
    items.sort((a, b) => (desc ? (b.date > a.date ? 1 : b.date < a.date ? -1 : 0) : (a.date > b.date ? 1 : a.date < b.date ? -1 : 0)));

    const months = [];
    const index = new Map();
    const monthNames = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
    for (const m of items) {
      const mk = m.date.slice(0, 7);
      let mo = index.get(mk);
      if (!mo) {
        mo = { key: mk, label: monthNames[Number(m.date.slice(5, 7)) - 1] || mk, days: [], map: new Map() };
        index.set(mk, mo);
        months.push(mo);
      }
      let day = mo.map.get(m.date);
      if (!day) {
        day = { date: m.date, label: dayLabel(m.date), items: [] };
        mo.map.set(m.date, day);
        mo.days.push(day);
      }
      day.items.push(m);
    }
    return months;
  }

  function dayLabel(date) {
    const t = today();
    if (date === t) return '今天';
    if (date === daysAgo(1)) return '昨天';
    if (date === daysAgo(2)) return '前天';
    const p = date.split('-');
    return Number(p[1]) + '月' + Number(p[2]) + '日';
  }

  // 卡片角标：预约 / 全N集 / HD
  function badge(m) {
    if (!m) return '';
    if (m.date && m.date > today()) return '预约';
    if (m.type === 'tv') {
      const ep = m.seasons && m.seasons[0];
      if (ep) return '全' + ep + '集';
      return '剧集';
    }
    return m.rating >= 7 ? 'HD' : 'HD';
  }

  function norm(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, '')
      .replace(/[·:：,，.。!！?？'"“”‘’\-—_()（）\[\]【】]/g, '');
  }
  function search(q, limit) {
    const key = norm(q);
    if (!key) return [];
    const out = [];
    for (const m of all()) {
      const n = norm(m.name);
      if (!n.includes(key)) continue;
      out.push({ m, s: n === key ? 0 : n.startsWith(key) ? 1 : 2 });
      if (out.length > 2000) break;
    }
    out.sort((a, b) => a.s - b.s || (b.m.rating - a.m.rating));
    return out.slice(0, limit || 90).map((x) => x.m);
  }

  // 筛选（搜索页用）
  function filter(list, opts) {
    const o = opts || {};
    return list.filter((m) => {
      if (o.type && o.type !== 'all' && m.type !== o.type) return false;
      if (o.year && o.year !== 'all' && m.year !== o.year) return false;
      if (o.country && o.country !== 'all' && m.country !== o.country) return false;
      return true;
    });
  }

  function countries() {
    const map = new Map();
    for (const m of all()) if (m.country) map.set(m.country, (map.get(m.country) || 0) + 1);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  }

  // 相关推荐：同类型的近邻（同地区优先）
  function related(m, n) {
    if (!m) return [];
    const pool = all().filter((x) => x.key !== m.key && x.type === m.type);
    const same = pool.filter((x) => x.country && x.country === m.country);
    const rest = pool.filter((x) => !same.includes(x));
    same.sort((a, b) => b.rating - a.rating);
    rest.sort((a, b) => b.rating - a.rating);
    return same.concat(rest).slice(0, n || 12);
  }

  // 片库热更新后要清掉按 key 缓存的旧对象
  function reset() {
    cache.clear();
    all.cache = null;
    all.cacheVersion = null;
  }

  global.LiteFlixLibrary = {
    available: () => !!data(),
    version, media, byId, rails, rail, rankings, all, years, calendar, badge,
    search, filter, countries, related, norm, today, reset
  };
})(typeof window !== 'undefined' ? window : globalThis);
