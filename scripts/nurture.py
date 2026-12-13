#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""养源池：死掉的源不删，搬进 nurture.json 存着，每轮顺手唤醒几个。

为什么要有它：很多台/站不是真死，是当天的 CDN、DNS 或证书抽风；海外测活机连不上
国内节点更是家常便饭。直接删掉等于永久损失，留着偶尔试一次成本极低。

结构：
{
  "cms":  [{"id","name","api","deadSince","tries","lastTry","why"}],
  "live": [{"name","group","url","deadSince","tries","lastTry","why"}],
  "updated": "2026-12-14 03:00 UTC"
}

调用方：probe_sources.py（cms）、probe_live.py（live）
"""
import json
import os
import time

PATH = "nurture.json"


def _p(path):
    return path or os.environ.get("NURTURE_PATH") or PATH
CAP = 400          # 池子上限，超了丢最老的，避免无限膨胀


def _now():
    return time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())


def _today():
    return time.strftime("%Y-%m-%d", time.gmtime())


def load(path=None):
    path = _p(path)
    d = {}
    if os.path.exists(path):
        try:
            d = json.load(open(path, encoding="utf-8"))
        except Exception:
            d = {}
    d.setdefault("cms", [])
    d.setdefault("live", [])
    return d


def save(d, path=None):
    path = _p(path)
    d["updated"] = _now()
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def _key(kind):
    return "api" if kind == "cms" else "url"


def pick(kind, n, path=None):
    """挑最久没试过的 n 个出来唤醒"""
    d = load(path)
    key = _key(kind)
    lst = [e for e in d[kind] if e.get(key)]
    lst.sort(key=lambda e: e.get("lastTry") or "")
    return lst[:n]


def bury(kind, item, why, path=None):
    """刚被判死的源，搬进池子（已在池子里就累加次数）"""
    d = load(path)
    key = _key(kind)
    lst = d[kind]
    for e in lst:
        if e.get(key) == item.get(key):
            e["tries"] = int(e.get("tries") or 0) + 1
            e["lastTry"] = _now()
            e["why"] = why
            break
    else:
        rec = {k: item.get(k) for k in (key, "id", "name", "group") if item.get(k)}
        rec.update({"deadSince": _today(), "tries": 1, "lastTry": _now(), "why": why})
        lst.append(rec)
    d[kind] = lst[-CAP:]
    save(d, path)


def touch(kind, item, why, path=None):
    """唤醒试了一次还是不通，更新一下时间，别每轮都试它"""
    d = load(path)
    key = _key(kind)
    for e in d[kind]:
        if e.get(key) == item.get(key):
            e["tries"] = int(e.get("tries") or 0) + 1
            e["lastTry"] = _now()
            e["why"] = why
            break
    else:
        bury(kind, item, why, path)
        return
    save(d, path)


def revive(kind, item, path=None):
    """活了，从池子里请出去"""
    d = load(path)
    key = _key(kind)
    before = len(d[kind])
    d[kind] = [e for e in d[kind] if e.get(key) != item.get(key)]
    if len(d[kind]) != before:
        save(d, path)
    return before - len(d[kind])
