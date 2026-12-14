#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
给片库逐条配国内可达的海报：豆瓣搜索 → 海报地址。
用法: python harvest_douban.py --src src/catalog-data.js --out src/posters.json

输出 { "tmdbId": "https://img9.doubanio.com/view/photo/m_ratio_poster/public/pXXXX.jpg" }
匹配不到的直接不写，前端回落到占位图。
"""
import argparse, json, re, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/120.0 Safari/537.36')
BASE = 'https://movie.douban.com/j/subject_suggest?q='


def fetch(title, tries=3):
    url = BASE + urllib.parse.quote(title)
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={
                'User-Agent': UA, 'Referer': 'https://movie.douban.com/'})
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.loads(r.read().decode('utf-8', 'ignore'))
        except Exception:
            if i == tries - 1:
                return None
            time.sleep(1.2 * (i + 1))
    return None


def norm(s):
    s = (s or '').lower()
    s = re.sub(r'[\s·・:：,，.。!！?？\'"“”‘’\-—_()（）\[\]【】]+', '', s)
    return s


def score(it, title, year, kind):
    t = norm(title)
    n = norm(it.get('title') or '')
    if not t or not n:
        return -1
    s = 60 if n == t else (25 if (t in n or n in t) else -1)
    if s < 0:
        return -1
    try:
        cy = int(str(it.get('year') or '0')[:4])
    except Exception:
        cy = 0
    if year and cy:
        d = abs(cy - year)
        s += 35 if d == 0 else (18 if d == 1 else (-15 if d > 3 else 0))
    if (it.get('type') or '') == kind:
        s += 10
    return s


def pick(data, title, year, kind):
    best, best_s = None, 0
    for it in (data or []):
        s = score(it, title, year, kind)
        if s > best_s:
            best_s, best = s, it
    if not best or best_s < 30:
        return ''
    img = best.get('img') or ''
    # 用中等尺寸（约 200px 宽），卡片和详情都够
    return img.replace('/s_ratio_poster/', '/m_ratio_poster/')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', default='src/catalog-data.js')
    ap.add_argument('--out', default='src/posters.json')
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--workers', type=int, default=3)
    ap.add_argument('--delay', type=float, default=0.3)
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
    try:
        prev = json.load(open(a.out, encoding='utf-8'))
        out.update(prev)
        print('续跑，已有 %d 条' % len(out), flush=True)
    except Exception:
        pass

    def work(kv):
        key, t = kv
        kind, tid, title = t[0], t[1], t[2]
        try:
            year = int(str(t[3] or '')[:4])
        except Exception:
            year = 0
        time.sleep(a.delay)
        return tid, pick(fetch(title), title, year, kind), title

    with ThreadPoolExecutor(max_workers=a.workers) as ex:
        futs = [ex.submit(work, kv) for kv in items if str(kv[1][1]) not in out]
        print('待抓 %d' % len(futs), flush=True)
        for f in as_completed(futs):
            tid, url, title = f.result()
            done += 1
            if url:
                out[str(tid)] = url
            else:
                miss.append(title)
            if done % 100 == 0:
                json.dump(out, open(a.out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
                print('  %d 命中 %d' % (done, len(out)), flush=True)

    json.dump(out, open(a.out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print('完成: 命中 %d / %d' % (len(out), len(items)), flush=True)
    if miss:
        open(a.out + '.miss.txt', 'w', encoding='utf-8').write('\n'.join(miss))


if __name__ == '__main__':
    main()
