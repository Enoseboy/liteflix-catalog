#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""直播源每日测活，更新 live.json。

判据（比点播严一格，因为直播没有"换一集"的余地）：
  1. 清单 200 + 含 #EXTM3U
  2. 如果是 master，取第一个清晰度再拉一次
  3. 取第一个分片真拉一次（Range 只取头部）→ 200/206
  4. 只有清单/分片**连续** DROP_AFTER 天不通才删；官网频道（只有 page、没有 url）永远保留

用法：
  python tools/probe_live.py                       # 测 publish/live.json
  python tools/probe_live.py --file live.json --dry
"""
import argparse
import json
import os
import re
import ssl
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nurture
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

UA = ("Mozilla/5.0 (Linux; Android 14; 23116PN5BC) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36")
TIMEOUT = 10
DROP_AFTER = 7        # 海外机连不上国内台很常见，给一周缓冲
MAX_POOL = 120        # 候选池一次最多并进来这么多
REVIVE = 25           # 每轮从养源池里唤醒这么多个试试
MAX_TOTAL = 150       # live.json 上限，太多会让 App 首屏变慢
WORKERS = 10

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE      # 不少地方台证书链不全，手机上也是这待遇


def nkey(n):
    """频道名归一化：去空格/横线，纪录=记录，用来防同台不同写法重复入库"""
    n = re.sub(r"[\s\-_·|]", "", str(n or "")).lower()
    return n.replace("纪录", "记录")


def enc(url):
    return urllib.parse.quote(str(url), safe=":/?&=%#[]@!$'()*+,;~")


def fetch(url, timeout=TIMEOUT, ranged=False):
    h = {"User-Agent": UA, "Accept": "*/*"}
    if ranged:
        h["Range"] = "bytes=0-2047"
    req = urllib.request.Request(enc(url), headers=h)
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
        return r.status, r.geturl(), r.read(8192)


def first_uri(playlist, base):
    """master 里第一个清晰度，或媒体清单里第一个分片"""
    for line in playlist.splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        return urllib.parse.urljoin(base, s)
    return None


def probe(ch):
    url = ch.get("url")
    if not url:
        return {**ch, "alive": True, "why": "官网"}
    if not url.lower().startswith("https://"):
        return {**ch, "alive": False, "why": "非 https"}
    t0 = time.time()
    try:
        code, final, body = fetch(url)
    except urllib.error.HTTPError as e:
        return {**ch, "alive": False, "why": "清单 HTTP %s" % e.code}
    except Exception as e:
        return {**ch, "alive": False, "why": "清单 %s" % type(e).__name__}
    txt = body.decode("utf-8", "ignore")
    if code != 200 or "#EXTM3U" not in txt:
        return {**ch, "alive": False, "why": "不是 m3u8（%s）" % code}

    # master → 跟一层
    if "#EXT-X-STREAM-INF" in txt:
        nxt = first_uri(txt, final)
        if not nxt:
            return {**ch, "alive": False, "why": "master 里没有子清单"}
        try:
            code2, final2, body2 = fetch(nxt)
            if code2 != 200:
                return {**ch, "alive": False, "why": "子清单 HTTP %s" % code2}
            final, txt = final2, body2.decode("utf-8", "ignore")
        except Exception as e:
            return {**ch, "alive": False, "why": "子清单 %s" % type(e).__name__}

    # 分片
    seg = first_uri(txt, final)
    if not seg:
        return {**ch, "alive": True, "why": "清单 OK（无分片，可能是空台）"}
    try:
        sc, _u, _b = fetch(seg, ranged=True)
    except urllib.error.HTTPError as e:
        return {**ch, "alive": False, "why": "分片 HTTP %s" % e.code}
    except Exception as e:
        return {**ch, "alive": False, "why": "分片 %s" % type(e).__name__}
    ms = int((time.time() - t0) * 1000)
    if sc in (200, 206):
        return {**ch, "alive": True, "why": "OK %dms" % ms}
    return {**ch, "alive": False, "why": "分片 %s" % sc}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default="publish/live.json")
    ap.add_argument("--pool", default=None, help="并入 discover_sources.py 产出的 candidates.json")
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args()
    if a.dry:      # dry run 不写养源池，免得手测把仓库文件改了
        import tempfile
        os.environ["NURTURE_PATH"] = os.path.join(tempfile.gettempdir(), "liteflix-nurture-dry.json")
    if not os.path.exists(a.file):
        sys.exit("找不到 %s" % a.file)

    doc = json.load(open(a.file, encoding="utf-8"))
    chans = list(doc.get("channels") or [])
    fail = doc.get("fail") or {}
    if a.pool and os.path.exists(a.pool):
        try:
            pool_doc = json.load(open(a.pool, encoding="utf-8"))
        except Exception:
            pool_doc = {}
        have = {c.get("url") for c in chans if c.get("url")}
        names = {nkey(c.get("name")) for c in chans if c.get("name")}
        add = 0
        for c in (pool_doc.get("live") or [])[:MAX_POOL]:
            nm = nkey(c.get("name"))
            if c.get("url") and c["url"] not in have and nm not in names:
                names.add(nm)
                chans.append({**c, "_new": True})
                have.add(c["url"])
                add += 1
        print("  候选池并入 %d 个（测不过就不写进 live.json）" % add)
    # 养源池：挑最久没试过的几个顺手唤醒（通了就自动回 live.json）
    rev = nurture.pick("live", REVIVE)
    if rev:
        have_url = {c.get("url") for c in chans if c.get("url")}
        for e in rev:
            if e.get("url") and e["url"] not in have_url:
                chans.append({**e, "_revive": True})
        print("  养源池唤醒 %d 个" % len([c for c in chans if c.get("_revive")]))

    print("待测 %d 个频道…" % len(chans))

    with ThreadPoolExecutor(WORKERS) as ex:
        res = list(ex.map(probe, chans))

    keep, bad, got_back = [], 0, 0
    for r in res:
        name = r.get("name", "?")
        if r["alive"] and r.get("_revive"):
            nurture.revive("live", r)
            got_back += 1
            print("  ↺ %-18s %-22s 复活，回列表" % (name, r["why"]))
        if r["alive"]:
            keep.append({k: v for k, v in r.items() if k not in ("alive", "why")})
            fail.pop(name, None)
            continue
        if r.get("_revive"):
            if not r["alive"]:
                nurture.touch("live", r, r["why"])
                print("  ✘ %-18s %-22s（唤醒仍不通，留池子）" % (name, r["why"]))
            continue
        if r.get("_new"):
            print("  ✘ %-18s %-22s（候选，不收）" % (name, r["why"]))
            continue
        n = int(fail.get(name, 0)) + 1
        if r.get("url") and n < DROP_AFTER:
            fail[name] = n
            keep.append({k: v for k, v in r.items() if k not in ("alive", "why")})
            bad += 1
            print("  ✘ %-18s %-22s（第 %d 天，先留着）" % (name, r["why"], n))
        elif r.get("url"):
            fail.pop(name, None)
            bad += 1
            rec = {k: v for k, v in r.items() if k not in ("alive", "why")}
            nurture.bury("live", rec, r["why"])
            print("  ✘ %-18s %-22s（连续 %d 天，搬进养源池）" % (name, r["why"], n))
        else:
            keep.append({k: v for k, v in r.items() if k not in ("alive", "why")})
    pool = nurture.load()
    print("\n保留 %d 个（%d 个这轮不通但不删，%d 个复活）｜养源池现有 直播 %d / 点播 %d"
          % (len(keep), bad, got_back, len(pool["live"]), len(pool["cms"])))

    if a.dry:
        print("(dry run，未写入)")
        return
    if len(keep) > MAX_TOTAL:
        keep = keep[:MAX_TOTAL]
    for c in keep:
        c.pop("_new", None)
    for c in keep:
        c.pop("_revive", None)
    doc["channels"] = keep
    doc["fail"] = fail
    doc["checked"] = time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())
    tmp = a.file + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    os.replace(tmp, a.file)
    nurture.save(nurture.load())      # 保证 nurture.json 永远是合法 JSON（哪怕这一轮没动它）
    print("已写入 %s" % a.file)


if __name__ == "__main__":
    main()
