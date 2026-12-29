#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""采集站（苹果 CMS V10）每日测活，更新 sources.json。

判据（和直播源那套不一样，别看 CORS —— App 里的请求是壳子代发的）：
  1. /api.php/provide/vod/?ac=detail&wd=<片名> 返回 JSON，code=1，list 非空
  2. 取第一条的 vod_play_url 第一集，若是 m3u8 必须 200 且含 #EXTM3U
  3. 一个站连续 REMOVE_AFTER 天不通才移除（海外 runner 有时连不上只对国内开放的站，
     宁可留着让 App 自己跳过，也别一刀切）

用法：
  python tools/probe_sources.py                     # 测 publish/sources.json 里的站
  python tools/probe_sources.py --candidates        # 连候选池一起测
  python tools/probe_sources.py --file publish/sources.json --dry   # 只打印不写回
"""
import argparse
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nurture
from concurrent.futures import ThreadPoolExecutor

UA = ("Mozilla/5.0 (Linux; Android 14; 23116PN5BC) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36")
WORDS = ["流浪地球", "庆余年", "甄嬛传"]
TIMEOUT = 15
REMOVE_AFTER = 3          # 连续失败几天才搬进养源池
REVIVE = 20               # 每轮从养源池唤醒这么多个试试
WORKERS = 8

# 候选池：只放曾经人工核过、格式相同的站，脚本自动筛
CANDIDATES = [
    ("ffzy", "非凡", "https://api.ffzyapi.com"),
    ("bdzy", "百度", "https://api.apibdzy.com"),
    ("hhzy", "豪华", "https://hhzyapi.com"),
    ("guangsu", "光速", "https://api.guangsuapi.com"),
    ("360zy", "360", "https://www.360zy.com"),
    ("huya", "虎牙", "https://www.huyaapi.com"),
    ("jyzy", "金鹰", "https://jyzyapi.com"),
    ("lzi", "量子", "https://cj.lziapi.com"),
    ("suoni", "索尼", "https://suoniapi.com"),
    ("zuid", "最大", "https://api.zuidapi.com"),
    ("wujin", "无尽", "https://api.wujinapi.me"),
    ("bfzy", "暴风", "https://bfzyapi.com"),
    ("sdzy", "闪电", "https://sdzyapi.com"),
    ("tiankong", "天空", "https://api.tiankongapi.com"),
    ("kuaikan", "快看", "https://kuaikan-api.com"),
    ("wolong", "卧龙", "https://collect.wolongzyw.com"),
    ("jszy", "极速", "https://jszyapi.com"),
    ("rycj", "如意", "https://cj.rycjapi.com"),
    ("mdzy", "魔都", "https://www.mdzyapi.com"),
]

CTX = ssl.create_default_context()


def enc(url):
    """中文路径 / 空格必须转义，否则 urllib 直接 UnicodeEncodeError"""
    return urllib.parse.quote(str(url), safe=":/?&=%#[]@!$'()*+,;~")


def http_get(url, timeout=TIMEOUT, ua=UA, referer=None):
    req = urllib.request.Request(enc(url), headers={
        "User-Agent": ua,
        "Accept": "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
    })
    if referer:
        req.add_header("Referer", referer)
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
        return r.status, r.headers, r.read(65536)


def search(api, word):
    """返回 (ok, 说明, 第一集地址)"""
    url = api.rstrip("/") + "/api.php/provide/vod/?ac=detail&wd=" + urllib.parse.quote(word)
    t0 = time.time()
    try:
        code, _h, body = http_get(url)
    except urllib.error.HTTPError as e:
        return False, "HTTP %s" % e.code, None
    except Exception as e:
        return False, type(e).__name__, None
    if code != 200:
        return False, "HTTP %s" % code, None
    txt = body.decode("utf-8", "ignore").strip()
    if not txt.startswith("{"):
        # 被 WAF / 人机验证拦下来的，多数是 html 挑战页
        return False, "非 JSON（疑似被拦）", None
    try:
        d = json.loads(txt)
    except Exception:
        return False, "JSON 解析失败", None
    lst = d.get("list") or []
    if int(d.get("code") or 0) != 1 or not lst:
        return False, "无结果", None
    play = str(lst[0].get("vod_play_url") or "")
    first = ""
    for seg in re.split(r"[#]", play):
        if "$" in seg:
            u = seg.split("$", 1)[1].strip()
            if u.startswith("http"):
                first = u
                break
    ms = int((time.time() - t0) * 1000)
    return True, "%d 条 / %dms" % (len(lst), ms), first


def verify_play(url):
    """从播放地址里抽一个 m3u8 真拉一次；mp4 只做 HEAD"""
    if not url:
        return True, "无播放地址，跳过"
    low = url.lower()
    if ".m3u8" not in low and ".mp4" not in low and ".mkv" not in low:
        # 新版采集站给的是播放页（/play/xxxx），真地址要再解析，不算死
        return True, "页面型"
    if ".m3u8" not in low:
        # 不少站禁 HEAD，用 Range 只取头 1KB；416 也说明资源在
        try:
            req = urllib.request.Request(enc(url), headers={"User-Agent": UA, "Range": "bytes=0-1023"})
            with urllib.request.urlopen(req, timeout=TIMEOUT, context=CTX) as r:
                return r.status in (200, 206), "mp4 %s" % r.status
        except urllib.error.HTTPError as e:
            return e.code == 416, "mp4 HTTP %s" % e.code
        except Exception as e:
            return False, "mp4 %s" % type(e).__name__
    try:
        code, _h, body = http_get(url, timeout=TIMEOUT)
    except urllib.error.HTTPError as e:
        return False, "m3u8 HTTP %s" % e.code
    except Exception as e:
        return False, "m3u8 %s" % type(e).__name__
    head = body[:4096].decode("utf-8", "ignore")
    if code == 200 and "#EXTM3U" in head:
        return True, "m3u8 正常"
    return False, "m3u8 异常 %s" % code


def check(site):
    # 非苹果CMS结构的源（例如 gddyrs，kind 字段标明由 app/mac-source.js 专门适配），
    # 不走 /api.php/provide/vod 测活，直接当活保留，不能被连续失败搬进养源池
    if site.get("kind") and site["kind"] != "cms":
        return {**site, "alive": True, "why": "%s 源，不走 CMS 测活，跳过" % site["kind"], "play": True}
    api = site["api"]
    for w in WORDS:
        ok, why, first = search(api, w)
        if ok:
            good, sub = verify_play(first)
            # 接口通就算活；分片取不到只记一笔（测活机在海外，分片站常按 IP 限）
            return {**site, "alive": True, "why": why + " / " + sub, "play": good}
        if "无结果" not in why:      # 网络/拦截类错误，换词也没用
            return {**site, "alive": False, "why": why}
    return {**site, "alive": False, "why": "三个测试片名都无结果"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default="publish/sources.json")
    ap.add_argument("--candidates", action="store_true", help="并入内置候选池一起测")
    ap.add_argument("--pool", default=None, help="并入 discover_sources.py 产出的 candidates.json")
    ap.add_argument("--dry", action="store_true", help="不写回文件")
    a = ap.parse_args()
    if a.dry:      # dry run 不写养源池，免得手测把仓库文件改了
        import tempfile
        os.environ["NURTURE_PATH"] = os.path.join(tempfile.gettempdir(), "liteflix-nurture-dry.json")

    if not os.path.exists(a.file):
        sys.exit("找不到 %s（在仓库根目录跑）" % a.file)
    doc = json.load(open(a.file, encoding="utf-8"))
    sites = doc.get("sites") or []
    fail = doc.get("fail") or {}

    pool = list(sites)
    have = {s.get("id") for s in pool} | {s["api"].rstrip("/") for s in pool}
    if a.pool and os.path.exists(a.pool):
        try:
            pool_doc = json.load(open(a.pool, encoding="utf-8"))
        except Exception:
            pool_doc = {}
        for c in pool_doc.get("cms") or []:
            api = c.get("api") or ""
            if not api or api.rstrip("/") in have:
                continue
            have.add(api.rstrip("/"))
            pool.append({"id": c.get("id") or "p" + str(len(pool)), "name": c.get("name") or "新站",
                         "api": api, "on": True, "new": True})
        print("  候选池并入 %d 个" % (len(pool) - len(sites)))
    if a.candidates:
        for sid, name, api in CANDIDATES:
            if sid not in have and api.rstrip("/") not in have:
                pool.append({"id": sid, "name": name, "api": api, "on": True, "new": True})

    rev = nurture.pick("cms", REVIVE)
    if rev:
        for e in rev:
            pool.append({**e, "on": True, "_revive": True})
        print("  养源池唤醒 %d 个" % len(rev))

    print("待测 %d 个站…" % len(pool))
    with ThreadPoolExecutor(WORKERS) as ex:
        res = list(ex.map(check, pool))

    keep, dead, got_back = [], [], 0
    for r in res:
        sid = r["id"]
        if r["alive"] and r.get("_revive"):
            nurture.revive("cms", r)
            got_back += 1
            print("  ↺ %-6s %-22s 复活，回列表" % (r["name"], r["api"]))
        if r["alive"]:
            item = {"id": sid, "name": r["name"], "api": r["api"]}
            if r.get("kind"):
                item["kind"] = r["kind"]
            item["on"] = r.get("on", True)
            keep.append(item)
            fail.pop(sid, None)
            print("  ✔ %-6s %-22s %s" % (r["name"], r["api"], r["why"]))
        else:
            fail[sid] = int(fail.get(sid, 0)) + 1
            if fail[sid] >= REMOVE_AFTER:
                print("  ✘ %-6s %-22s %s（连续 %d 天，搬进养源池）" % (r["name"], r["api"], r["why"], fail[sid]))
                fail.pop(sid, None)
                nurture.bury("cms", {"id": sid, "name": r["name"], "api": r["api"]}, r["why"])
            elif r.get("new"):
                print("  ✘ %-6s %-22s %s（候选，不收）" % (r["name"], r["api"], r["why"]))
                fail.pop(sid, None)
            elif r.get("_revive"):
                nurture.touch("cms", r, r["why"])
                print("  ✘ %-6s %-22s %s（唤醒仍不通，留池子）" % (r["name"], r["api"], r["why"]))
            else:
                print("  ✘ %-6s %-22s %s（第 %d 天，先留着）" % (r["name"], r["api"], r["why"], fail[sid]))
                keep.append({"id": sid, "name": r["name"], "api": r["api"], "on": r.get("on", True)})
                dead.append(sid)

    if not keep:
        sys.exit("一个都没通，不覆盖（保留原文件）")

    out = dict(doc)
    out["sites"] = keep
    out["fail"] = fail

    out["checked"] = time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())
    npool = nurture.load()
    print("\n可用 %d / %d，不通 %d，复活 %d ｜养源池现有 点播 %d"
          % (len(keep) - len(dead), len(pool), len(dead), got_back, len(npool["cms"])))
    if a.dry:
        print("(dry run，未写入)")
        return
    tmp = a.file + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    os.replace(tmp, a.file)
    nurture.save(nurture.load())
    print("已写入 %s" % a.file)


if __name__ == "__main__":
    main()
