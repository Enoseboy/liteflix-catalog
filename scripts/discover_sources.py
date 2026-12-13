#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""找源：从 GitHub 上的公开聚合配置 / 开源列表里捞候选，初筛后写进 candidates.json。

流程：discover_sources.py（找 + 初筛）→ probe_sources.py / probe_live.py（严格测活）→ live.json / sources.json

初筛只做便宜的事，不当最终判官：
  - 采集站：能返回 JSON 就算过（真正的分片验证交给 probe_sources.py）
  - 直播：清单 200 + #EXTM3U 就算过（分片交给 probe_live.py）
  - 已经在 sources.json / live.json 里的、黑名单里的、非 https 的，直接丢

上游清单随时可以加，失败不影响其它；想临时补源见 --url。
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
from concurrent.futures import ThreadPoolExecutor

UA = ("Mozilla/5.0 (Linux; Android 14; 23116PN5BC) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36")
TIMEOUT = 20
PRE_TIMEOUT = 8
WORKERS = 10
MAX_CMS = 60
MAX_LIVE = 120

# 上游：GitHub 上公开维护的聚合配置 / 直播列表（2026-12-14 实测可下载）
UPSTREAMS = [
    ("box/m.json", "https://raw.githubusercontent.com/liu673cn/box/main/m.json"),
    ("YanG/Gather.m3u", "https://raw.githubusercontent.com/YanG-1989/m3u/main/Gather.m3u"),
    ("aptv/iptv.m3u", "https://raw.githubusercontent.com/Kimentanm/aptv/master/m3u/iptv.m3u"),
    ("iptv-org/cn.m3u", "https://iptv-org.github.io/iptv/countries/cn.m3u"),
    ("gao/js.json", "https://raw.githubusercontent.com/gaotianliuyun/gao/master/js.json"),
    ("fanmingming/ipv6.m3u", "https://raw.githubusercontent.com/fanmingming/live/main/tv/m3u/ipv6.m3u"),
]

# 永久拉黑：试过就是不行 / 带赌博广告 / 有版权风险，别再浪费时间
BLACK_HOSTS = {"0472.org"}   # 拦截页 / 实测 404

CH_NAME = re.compile(
    r"(CCTV|央视|卫视|凤凰|CGTN|中国|北京|上海|东方|湖南|浙江|江苏|广东|深圳|四川|山东|湖北|"
    r"河南|河北|黑龙江|辽宁|吉林|安徽|福建|江西|重庆|天津|陕西|山西|云南|贵州|广西|海南|甘肃|"
    r"青海|宁夏|新疆|西藏|内蒙古|东南|海峡|大湾区|纪实|纪录|少儿|戏曲|体育|影视|新闻)",
    re.IGNORECASE)
CMS_RE = re.compile(r"https?://[A-Za-z0-9.\-]+(?::\d+)?(?:/[^\s\"'\\,<>)]*)?/api\.php/provide/vod", re.I)

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE


def enc(u):
    return urllib.parse.quote(str(u), safe=":/?&=%#[]@!$'()*+,;~")


def get(url, timeout=TIMEOUT, tries=2):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(enc(url), headers={"User-Agent": UA, "Accept": "*/*"})
            with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
                return r.status, r.read()
        except Exception as e:
            last = e
            time.sleep(1.5 * (i + 1))
    raise last


def host_of(url):
    try:
        return (urllib.parse.urlparse(url).hostname or "").lower()
    except Exception:
        return ""


def norm_api(u):
    """把 .../xxx/api.php/provide/vod/... 收敛成 https://host 形式（和 sources.json 一致）"""
    p = urllib.parse.urlparse(u if "://" in u else "https://" + u)
    if not p.hostname:
        return None
    return "https://" + p.hostname + (":%d" % p.port if p.port else "")


def clean_name(n):
    """iptv-org 的频道名常带 [Not 24/7]、(600p) 这类注解，去掉"""
    n = re.sub(r"\[[^\]]*\]", "", n)
    n = re.sub(r"\((?:\d+p|\d{3,4}x\d{3,4}|Not 24/7|Geo-blocked|HD|SD)\)", "", n, flags=re.I)
    return re.sub(r"\s{2,}", " ", n).strip(" -_·")


def harvest(text, name):
    """从任意文本里捞采集站 / 直播源"""
    cms, live = [], []
    for m in CMS_RE.finditer(text):
        api = norm_api(m.group(0))
        if api:
            cms.append(api)
    # 直播：m3u 里的 #EXTINF 后一行是地址
    cur_name, cur_group = None, "其他"
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("#EXTINF"):
            mt = re.search(r",([^,]+)$", s)
            cur_name = mt.group(1).strip() if mt else None
            mg = re.search(r'group-title="([^"]*)"', s)
            cur_group = mg.group(1).strip() if mg else "其他"
        elif s.lower().startswith(("https://", "http://")) and cur_name:
            nm = clean_name(cur_name)
            if s.lower().startswith("https://") and nm and CH_NAME.search(nm):
                live.append({"name": nm[:24], "group": cur_group or "其他", "url": s})
            cur_name = None
    return name, cms, live


def pre_cms(api):
    url = api.rstrip("/") + "/api.php/provide/vod/?ac=detail&pg=1"
    try:
        code, body = get(url, PRE_TIMEOUT)
    except Exception:
        return None
    txt = body[:200000].decode("utf-8", "ignore").strip()
    if code == 200 and txt.startswith("{") and ('"list"' in txt or '"code"' in txt):
        return api
    return None


def pre_live(ch):
    url = ch["url"]
    try:
        code, body = get(url, PRE_TIMEOUT)
    except Exception:
        return None
    if code == 200 and "#EXTM3U" in body[:4096].decode("utf-8", "ignore"):
        return ch
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="candidates.json")
    ap.add_argument("--sources", default="sources.json")
    ap.add_argument("--live", default="live.json")
    ap.add_argument("--url", action="append", default=[], help="临时加一个上游地址")
    ap.add_argument("--no-pre", action="store_true", help="跳过初筛（只捞不测）")
    a = ap.parse_args()

    known_cms, known_live = set(), set()
    for f, key in ((a.sources, "sites"), (a.live, "channels")):
        if os.path.exists(f):
            for x in json.load(open(f, encoding="utf-8")).get(key) or []:
                u = x.get("api") or x.get("url")
                if u:
                    known_cms.add(host_of(u)) if x.get("api") else known_live.add(u)

    ups = list(UPSTREAMS) + [("cli", u) for u in a.url]
    cms_all, live_all = [], []
    for name, url in ups:
        try:
            code, body = get(url)
            if code != 200 or len(body) < 200:
                print("  ! %-20s 下载失败 %s" % (name, code))
                continue
            n, c, l = harvest(body.decode("utf-8", "ignore"), name)
            print("  · %-20s 采集站 %-3d 直播 %-3d" % (n, len(c), len(l)))
            cms_all += c
            live_all += l
        except Exception as e:
            print("  ! %-20s %s" % (name, type(e).__name__))

    # 去重 + 排除已知 / 黑名单 / 非 https
    cms, seen = [], set()
    for api in cms_all:
        h = host_of(api)
        if not h or h in seen or h in known_cms or h in BLACK_HOSTS:
            continue
        seen.add(h)
        cms.append(api)
    live, seen = [], set()
    for ch in live_all:
        h = host_of(ch["url"])
        if not h or ch["url"] in seen or ch["url"] in known_live or h in BLACK_HOSTS:
            continue
        seen.add(ch["url"])
        live.append(ch)

    print("\n初筛：采集站 %d 个、直播 %d 个（已去重、已排除在用的）" % (len(cms), len(live)))
    if not a.no_pre:
        with ThreadPoolExecutor(WORKERS) as ex:
            cms = [x for x in ex.map(pre_cms, cms[:MAX_CMS * 2]) if x]
            live = [x for x in ex.map(pre_live, live[:MAX_LIVE * 2]) if x]
        print("初筛通过：采集站 %d、直播 %d" % (len(cms), len(live)))

    out = {
        "generated": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()),
        "cms": [{"id": host_of(x).replace(".", "-"), "name": "新站 " + host_of(x), "api": x}
                for x in cms[:MAX_CMS]],
        "live": live[:MAX_LIVE],
    }
    if not out["cms"] and not out["live"]:
        print("这轮没捞到新东西（不覆盖旧文件）")
        return
    tmp = a.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    os.replace(tmp, a.out)
    print("已写入 %s" % a.out)


if __name__ == "__main__":
    main()
