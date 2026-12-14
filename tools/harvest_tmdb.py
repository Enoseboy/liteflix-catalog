#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
harvest_tmdb.py (v3, 2026-12) — 生成 LiteFlix v1.9 的离线片库 + 上映表

和 v2 的区别：
  1. 每条都带完整上映/首播日期（YYYY-MM-DD），否则做不了「发现 → 上映表」时间轴；
  2. 输出结构改成 {items:{id:[...]}, rails:[...], calendar:[...]}，同一条片只存一份，
     十条首页轨 + 上映表 + 排行榜共用，文件比 v2 小一半；
  3. 首页轨按网飞猫的分区逻辑重排（全球新片 / 本周电影 / 国剧 / 美剧 / 英剧 / 韩剧 /
     日剧 / 泰剧 / 漫剧 / 综艺），外加本周热门、高分电影、高分剧集；
  4. 上映表按年份往回抓到 2015，老片也有入口；
  5. 顺带算一个 version，客户端拿它判断要不要热更新。

用法：
  python harvest_tmdb.py                  # 默认走 127.0.0.1:7897 代理
  python harvest_tmdb.py --no-proxy
  python harvest_tmdb.py --years 2015,2027
"""
import argparse
import datetime
import json
import os
import sys
import time

try:
    import requests
except ImportError:
    sys.exit('需要 requests：pip install requests')

API = 'https://api.themoviedb.org/3'
KEY = os.environ.get('TMDB_KEY', '')
if not KEY:
    sys.exit('需要 TMDB_KEY 环境变量')
LANG = 'zh-CN'
IMG = 'https://image.tmdb.org/t/p/'
TODAY = datetime.date.today()


def year_range(start, end):
    return list(range(int(start), int(end) + 1))


# (行 id, 行标题, [(接口路径, 参数, 强制类型)], 排序方式)
RAILS = [
    ('global-new', '全球新片', [
        ('/movie/now_playing', {}, 'movie'),
        ('/tv/on_the_air', {}, 'tv'),
        ('/movie/upcoming', {}, 'movie'),
        ('/discover/tv', {'with_origin_country': 'CN', 'sort_by': 'first_air_date.desc',
                          'first_air_date.gte': (TODAY - datetime.timedelta(days=45)).isoformat(),
                          'vote_count.gte': 2}, 'tv'),
    ], 'date'),
    ('week-movie', '本周电影', [('/movie/popular', {}, 'movie')], 'as-is'),
    ('week-cn', '本周国剧', [('/discover/tv', {'with_original_language': 'zh', 'sort_by': 'popularity.desc',
                                               'vote_count.gte': 5, 'without_genres': '16,10763,10764,10766,10767'}, 'tv')], 'as-is'),
    ('week-us', '本周美剧', [('/discover/tv', {'with_origin_country': 'US', 'sort_by': 'popularity.desc',
                                               'vote_count.gte': 50, 'without_genres': '16,10763,10764,10766,10767'}, 'tv')], 'as-is'),
    ('week-gb', '本周英剧', [('/discover/tv', {'with_origin_country': 'GB', 'sort_by': 'popularity.desc',
                                               'vote_count.gte': 30, 'without_genres': '16,10763,10764,10766,10767'}, 'tv')], 'as-is'),
    ('week-kr', '本周韩剧', [('/discover/tv', {'with_original_language': 'ko', 'sort_by': 'popularity.desc',
                                               'vote_count.gte': 10, 'without_genres': '16,10763,10764,10766,10767'}, 'tv')], 'as-is'),
    ('week-jp', '本周日剧', [('/discover/tv', {'with_original_language': 'ja', 'sort_by': 'popularity.desc',
                                               'vote_count.gte': 10, 'without_genres': '16,10763,10764,10766,10767'}, 'tv')], 'as-is'),
    ('week-th', '本周泰剧', [('/discover/tv', {'with_original_language': 'th', 'sort_by': 'popularity.desc',
                                               'vote_count.gte': 5, 'without_genres': '16,10763,10764,10766,10767'}, 'tv')], 'as-is'),
    ('week-anime', '本周漫剧', [('/discover/tv', {'with_genres': '16', 'sort_by': 'popularity.desc',
                                                  'vote_count.gte': 20}, 'tv')], 'as-is'),
    ('week-variety', '本周综艺', [('/discover/tv', {'with_genres': '10764', 'sort_by': 'popularity.desc',
                                                    'vote_count.gte': 20}, 'tv')], 'as-is'),
    ('trending', '本周热门', [('/trending/all/week', {}, None)], 'as-is'),
    ('movie-top', '高分电影', [('/movie/top_rated', {}, 'movie')], 'as-is'),
    ('tv-top', '高分剧集', [('/tv/top_rated', {}, 'tv')], 'as-is'),
]

RANKINGS = [
    ('rank-movie-hot', '电影热榜', [('/movie/popular', {}, 'movie')]),
    ('rank-movie-top', '电影口碑榜', [('/movie/top_rated', {}, 'movie')]),
    ('rank-tv-hot', '剧集热榜', [('/tv/popular', {}, 'tv')]),
    ('rank-tv-top', '剧集口碑榜', [('/tv/top_rated', {}, 'tv')]),
]

COUNTRY_NAME = {
    'US': '美国', 'CN': '中国大陆', 'HK': '中国香港', 'TW': '中国台湾', 'JP': '日本',
    'KR': '韩国', 'GB': '英国', 'TH': '泰国', 'FR': '法国', 'DE': '德国', 'IN': '印度',
    'ES': '西班牙', 'IT': '意大利', 'CA': '加拿大', 'AU': '澳大利亚', 'RU': '俄罗斯',
}


def make_session(proxy):
    s = requests.Session()
    s.headers.update({'User-Agent': 'LiteFlix-harvest/3.0', 'Accept': 'application/json'})
    if proxy:
        s.proxies.update({'http': proxy, 'https': proxy})
    return s


STATS = {'req': 0, 'fail': 0}


def get(session, path, params):
    q = dict(params)
    q.update({'api_key': KEY, 'language': LANG})
    for attempt in range(3):
        STATS['req'] += 1
        try:
            r = session.get(API + path, params=q, timeout=25)
            if r.status_code == 429:
                time.sleep(2 + attempt * 2)
                continue
            if r.status_code != 200:
                STATS['fail'] += 1
                print('  ! %s %s -> %s' % (path, params, r.status_code))
                return []
            return r.json().get('results', [])
        except Exception as e:
            if attempt == 2:
                STATS['fail'] += 1
                print('  ! %s 失败: %s' % (path, e))
                return []
            time.sleep(1.5)
    return []


def norm(item, force):
    """TMDB 条目 → 扁元组 [type, id, 标题, 日期, 海报, 评分, 简介, 剧照, 地区码]"""
    mtype = force or item.get('media_type')
    if mtype not in ('movie', 'tv'):
        if item.get('title') or item.get('release_date'):
            mtype = 'movie'
        elif item.get('name') or item.get('first_air_date'):
            mtype = 'tv'
        else:
            return None
    title = item.get('title') or item.get('name') or ''
    date = item.get('release_date') or item.get('first_air_date') or ''
    poster = item.get('poster_path') or ''
    tid = item.get('id')
    if not tid or not title or not poster:
        return None
    rating = round(float(item.get('vote_average') or 0), 1)
    overview = (item.get('overview') or '').strip().replace('\n', ' ')
    if len(overview) > 110:
        overview = overview[:108] + '…'
    countries = item.get('origin_country') or []
    if not countries:
        countries = [c.get('iso_3166_1') for c in (item.get('production_countries') or []) if c.get('iso_3166_1')]
    country = countries[0] if countries else ''
    backdrop = item.get('backdrop_path') or ''
    return [mtype, int(tid), title, date, poster, rating, overview, backdrop, country]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--proxy', default='http://127.0.0.1:7897')
    ap.add_argument('--no-proxy', action='store_true')
    ap.add_argument('--pages', type=int, default=2, help='每条首页轨取几页')
    ap.add_argument('--years', default=None, help='上映表年份范围，如 2015,2027')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'src', 'catalog-data.js'))
    ap.add_argument('--json-out', default=None, help='同时输出纯 JSON（给远程配置用）')
    args = ap.parse_args()

    this_year = TODAY.year
    years = year_range(*(args.years.split(',') if args.years else (this_year - 11, this_year + 1)))

    session = make_session(None if args.no_proxy else args.proxy)
    items = {}          # 'movie:123' -> tuple
    order = []          # 稳定的 item 顺序

    def remember(tuple_):
        key = '%s:%s' % (tuple_[0], tuple_[1])
        if key not in items:
            items[key] = tuple_
            order.append(key)
        return key

    def collect(path, params, force, pages):
        out = []
        for page in range(1, pages + 1):
            p = dict(params)
            p['page'] = page
            for it in get(session, path, p):
                n = norm(it, force)
                if n:
                    out.append(n)
        return out

    # ---------- 首页轨 ----------
    rails = []
    for rail_id, title, sources, sort_mode in RAILS:
        seen, entries = set(), []
        for path, params, force in sources:
            found = collect(path, params, force, args.pages)
            for n in found:
                key = '%s:%s' % (n[0], n[1])
                if key in seen:
                    continue
                seen.add(key)
                entries.append(n)
        if sort_mode == 'date':
            entries.sort(key=lambda x: (x[3] or '0000-00-00'), reverse=True)
        entries = entries[:40]
        ids = [remember(n) for n in entries]
        if ids:
            rails.append({'id': rail_id, 'title': title, 'ids': ids})
            print('  %-14s %-8s %3d' % (rail_id, title, len(ids)))

    # ---------- 排行榜 ----------
    rankings = []
    for rail_id, title, sources in RANKINGS:
        seen, ids = set(), []
        for path, params, force in sources:
            for n in collect(path, params, force, 1):
                key = remember(n)
                if key in seen:
                    continue
                seen.add(key)
                ids.append(key)
        if ids:
            rankings.append({'id': rail_id, 'title': title, 'ids': ids[:30]})
            print('  %-14s %-8s %3d' % (rail_id, title, len(ids)))

    # ---------- 上映表：最近两个月（时间轴顶部要能显示“今天/昨天”） ----------
    for n in collect('/discover/movie', {'sort_by': 'primary_release_date.desc',
                                         'primary_release_date.gte': (TODAY - datetime.timedelta(days=60)).isoformat(),
                                         'with_release_type': '2|3', 'vote_count.gte': 0}, 'movie', 3):
        remember(n)
    for n in collect('/discover/tv', {'sort_by': 'first_air_date.desc',
                                      'first_air_date.gte': (TODAY - datetime.timedelta(days=60)).isoformat(),
                                      'vote_count.gte': 0}, 'tv', 3):
        remember(n)

    # ---------- 上映表：按年份往回抓（老片入口） ----------
    print('  年份抓取：%s' % ', '.join(str(y) for y in years))
    for y in years:
        for path, params, force in (
            ('/discover/movie', {'primary_release_year': y, 'sort_by': 'vote_count.desc',
                                 'vote_count.gte': 50}, 'movie'),
            ('/discover/tv', {'first_air_date_year': y, 'sort_by': 'vote_count.desc',
                              'vote_count.gte': 30}, 'tv'),
        ):
            for n in collect(path, params, force, 2 if y >= this_year - 3 else 1):
                remember(n)
    # 即将上映：按日期升序，给时间轴顶部
    for n in collect('/movie/upcoming', {'sort_by': 'popularity.desc'}, 'movie', 3):
        remember(n)
    for n in collect('/discover/tv', {'sort_by': 'first_air_date.asc',
                                      'first_air_date.gte': TODAY.isoformat(),
                                      'vote_count.gte': 0}, 'tv', 2):
        remember(n)

    # ---------- 剧集季/集数（选集面板要真实集数，不能糊编） ----------
    tv_keys = [k for k in order if items[k][0] == 'tv']
    print('  补剧集季/集数：%d 部' % len(tv_keys))
    from concurrent.futures import ThreadPoolExecutor

    def fetch_seasons(key):
        tid = items[key][1]
        q = {'api_key': KEY, 'language': LANG}
        for attempt in range(2):
            try:
                r = session.get('%s/tv/%s' % (API, tid), params=q, timeout=25)
                if r.status_code != 200:
                    return key, ''
                data = r.json()
                seasons = [s for s in (data.get('seasons') or []) if (s.get('season_number') or 0) >= 1]
                seasons.sort(key=lambda s: s.get('season_number') or 0)
                spec = ','.join(str(min(int(s.get('episode_count') or 0), 60)) for s in seasons[:12])
                return key, spec
            except Exception:
                time.sleep(1)
        return key, ''

    done = 0
    with ThreadPoolExecutor(max_workers=8) as pool:
        for key, spec in pool.map(fetch_seasons, tv_keys):
            if len(items[key]) < 10:
                items[key].append(spec)
            else:
                items[key][9] = spec
            done += 1
            if done % 100 == 0:
                print('    %d/%d' % (done, len(tv_keys)))
    # movie 也补齐长度，保持元组第 10 位一致
    for k in order:
        if len(items[k]) < 10:
            items[k].append('')

    # 按日期排序的日历（新的在上）
    calendar = [k for k in sorted(order, key=lambda k: (items[k][3] or '0000-00-00'), reverse=True)
                if items[k][3]]

    version = datetime.datetime.now().strftime('%Y.%m.%d.%H%M')
    payload = {
        'version': version,
        'updated': TODAY.isoformat(),
        'source': 'TMDB (zh-CN) via LiteFlix harvest v3',
        'items': {k: items[k] for k in order},
        'rails': rails,
        'rankings': rankings,
        'calendar': calendar,
    }
    js = ('/* 自动生成：harvest_tmdb.py v3，%s，%d 部，%d 条首页轨 */\n'
          'window.liteflixCatalog=' % (version, len(items), len(rails))) + \
         json.dumps(payload, ensure_ascii=False, separators=(',', ':')) + ';\n'
    with open(args.out, 'w', encoding='utf-8') as f:
        f.write(js)
    if args.json_out:
        with open(args.json_out, 'w', encoding='utf-8') as f:
            json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))

    dates = [items[k][3] for k in items if items[k][3]]
    print('\n完成：%d 部 / %d 条轨 / %d 个排行榜 / 日历 %d 部（%s ~ %s）'
          % (len(items), len(rails), len(rankings), len(calendar),
             min(dates) if dates else '-', max(dates) if dates else '-'))
    print('请求 %d 次，失败 %d 次，文件 %.0f KB'
          % (STATS['req'], STATS['fail'], os.path.getsize(args.out) / 1024))
    print('输出：%s' % os.path.abspath(args.out))


if __name__ == '__main__':
    main()
