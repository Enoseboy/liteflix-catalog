#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从 WMDB（国内可访问的 TMDB 镜像）给片库逐条配海报。
用法: python harvest_wmdb.py --src src/catalog-data.js --out src/posters.json

只做一件事：拿片名 + 年份去 WMDB 搜，挑最像的一条，把海报地址存进映射表。
匹配不到的留空，前端回落到原 TMDB 地址（有代理的人还能用）。
"""
import argparse, json, re, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

API = 'https://api.wmdb.tv/api/v1/movie/search'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) LiteFlix-poster-bot'


def fetch(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=12) as r:
                return json.loads(r.read().decode('utf-8', 'ignore'))
        except Exception:
            if i == tries - 1:
                return None
            time.sleep(0.6 * (i + 1))
    return None


def norm(s):
    s = (s or '').lower()
    s = re.sub(r'[\s·・:：,，.。!！?？\'"“”‘’\-—_()（）\[\]【】]+', '', s)
    for w in ('themovie', 'movie', 'season', '第', '季'):
        s = s.replace(w, '')
    return s


def score(item, title, year, kind):
    cands = [item.get('originalName') or ''] + [d.get('name') or '' for d in (item.get('data') or [])]
    names = [norm(c) for c in cands if c]
    t = norm(title)
    s = 0
    if t and any(n == t for n in names):
        s += 60
    elif t and any(t in n or n in t for n in names if n):
        s += 25
    if not s:
        return -1
    try:
        cy = int(str(item.get('year') or '0')[:4])
    except Exception:
        cy = 0
    if year and cy:
        d = abs(cy - year)
        s += 35 if d == 0 else (18 if d == 1 else (-10 if d > 3 else 0))
    ctype = (item.get('type') or '').lower()
    if (kind == 'tv' and ctype.startswith('tv')) or (kind == 'movie' and ctype.startswith('movie')):
        s += 10
    return s


def pick(data, title, year, kind):
    if not data:
        return ''
    best, best_s = '', -1
    for it in data:
        s = score(it, title, year, kind)
        if s > best_s:
            best_s, best = s, it
    if best_s < 25:
        return ''
    for d in (best.get('data') or []):
        if d.get('poster'):
            return d['poster']
    return ''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', default='src/catalog-data.js')
    ap.add_argument('--out', default='src/posters.json')
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--workers', type=int, default=4)
    a = ap.parse_args()

    raw = open(a.src, encoding='utf-8').read()
    m = re.search(r'window\.liteflixCatalog\s*=\s*(\{.*\})\s*;?\s*$', raw, re.S)
    if not m:
        sys.exit('解析不到片库 JSON')
    cat = json.loads(m.group(1))
    items = list(cat['items'].items())
    if a.limit:
        items = items[:a.limit]
    print('条目 %d' % len(items), flush=True)

    out, miss, done = {}, [], 0

    def work(kv):
        key, t = kv
        kind, tid, title = t[0], t[1], t[2]
        try:
            year = int(str(t[3] or '')[:4])
        except Exception:
            year = 0
        q = urllib.parse.urlencode({'q': title, 'limit': 8})
        d = fetch(API + '?' + q)
        url = pick((d or {}).get('data'), title, year, kind)
        return tid, url, title

    with ThreadPoolExecutor(max_workers=a.workers) as ex:
        futs = [ex.submit(work, kv) for kv in items]
        for f in as_completed(futs):
            tid, url, title = f.result()
            done += 1
            if url:
                out[str(tid)] = url
            else:
                miss.append(title)
            if done % 100 == 0:
                print('  %d/%d 命中 %d' % (done, len(items), len(out)), flush=True)

    json.dump(out, open(a.out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print('完成: 命中 %d / %d (%.0f%%)' % (len(out), len(items), 100.0 * len(out) / max(1, len(items))), flush=True)
    if miss:
        open(a.out + '.miss.txt', 'w', encoding='utf-8').write('\n'.join(miss))
        print('未命中 %d 条，明细见 %s.miss.txt' % (len(miss), a.out), flush=True)


if __name__ == '__main__':
    main()
