#!/usr/bin/env python3
"""VOD probe and shared HLS verifier. API reachability is not playback."""
import argparse
import re
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from itertools import zip_longest
from urllib.parse import quote, urlsplit

if __name__ == "__main__":
    sys.dont_write_bytecode = True

if __package__:
    from . import discover_sources as src, nurture
else:
    import discover_sources as src
    import nurture

WORDS = ["流浪地球", "庆余年", "甄嬛传"]
REMOVE_AFTER = 3
REVIVE = 20
WORKERS = 8
MAX_PENDING = 60
MAX_TOTAL = 12
TRIAL = re.compile(r"预告|花絮|片段|特辑|试看|trial|trailer|preview|teaser", re.I)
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
    ("hnzy", "红牛", "https://www.hongniuzy2.com"),
]


def media(url, stage, allowed, transport, *, ranged=False, limit=2**20):
    try:
        final, body = src.fetch(url, allowed=allowed, transport=transport, media=True,
                                ranged=ranged, limit=limit)
        if not body or (stage != "key" and body.lstrip().lower().startswith((b"<", b"{"))):
            raise src.Reject("empty_or_page")
        return final, body
    except src.Reject as exc:
        raise src.Reject(stage + ":" + str(exc)) from None


def attrs(line):
    return {m[1]: m[2].strip('"') for m in re.finditer(
        r'(?:^|,)\s*([A-Z0-9-]+)=("[^"]*"|[^,]+)', line.partition(":")[2])}


def byte_window(raw, stage):
    if raw is None:
        return True
    span = re.fullmatch(r"([1-9][0-9]{0,9})@([0-9]{1,12})", raw)
    if not span:
        raise src.Reject(stage + ":range_unproven")
    length, start = map(int, span.groups())
    return start, start + min(length, 1024) - 1


def sample_segment(data):
    """Recognize clear media format prefixes, not decoding."""
    return ((len(data) >= 377 and (data[0], data[188], data[376]) == (71, 71, 71))
            or (len(data) >= 8 and data[4:8] in (b"ftyp", b"moof", b"styp", b"sidx")
                and int.from_bytes(data[:4], "big") >= 8)
            or data.startswith(b"ID3")
            or (len(data) >= 7 and data[0] == 0xff and (data[1] & 0xf6) == 0xf0))


def verify_play(url, allowed, transport=src.wire):
    """Check one variant + declared default audio, not decoding or sustained playback."""
    seen, refs = set(), set()

    def sample_reference(base, kind, a):
        if not a.get("URI"):
            raise src.Reject(kind + ":uri")
        target = src.join(base, a["URI"])
        ranged = byte_window(a.get("BYTERANGE"), kind) if kind == "map" else False
        if (kind, target, ranged) in refs:
            return
        if len(refs) >= 12:
            raise src.Reject("manifest:references")
        _, payload = media(target, kind, allowed, transport, ranged=ranged, limit=16)
        if kind == "key" and len(payload) != 16:
            raise src.Reject("key:size")
        refs.add((kind, target, ranged))

    def playlist(requested, stage, top=False):
        if requested in seen:
            raise src.Reject(stage + ":loop")
        base, data = media(requested, stage, allowed, transport)
        if base in seen:
            raise src.Reject(stage + ":loop")
        seen.update((requested, base))
        try:
            lines = [s.strip() for s in data.decode("utf-8-sig").splitlines() if s.strip()]
        except UnicodeError:
            raise src.Reject(stage + ":encoding") from None
        if not lines or lines[0] != "#EXTM3U":
            raise src.Reject(stage + ":format")
        master = any(line.startswith("#EXT-X-STREAM-INF:") for line in lines)
        if master and not top:
            raise src.Reject(stage + ":depth")
        variant, renditions, first = None, [], None
        encrypted, valid_duration, pending_range = False, False, None
        for i, line in enumerate(lines[1:], 1):
            if line.startswith("#EXT-X-MEDIA:"):
                renditions.append(attrs(line))
            elif line.startswith("#EXT-X-STREAM-INF:") and variant is None:
                if i + 1 < len(lines) and not lines[i + 1].startswith("#"):
                    variant = src.join(base, lines[i + 1]), attrs(line)
            elif line.startswith(("#EXT-X-KEY:", "#EXT-X-SESSION-KEY:")):
                a = attrs(line)
                if a.get("METHOD") == "NONE":
                    encrypted = False
                    continue
                if a.get("METHOD") != "AES-128" or a.get("KEYFORMAT", "identity") != "identity":
                    raise src.Reject("key:unsupported")
                sample_reference(base, "key", a)
                encrypted = True
            elif line.startswith("#EXT-X-MAP:"):
                sample_reference(base, "map", attrs(line))
            elif line.startswith("#EXTINF:"):
                try:
                    duration = float(line.split(":", 1)[1].split(",", 1)[0])
                    valid_duration = 0 < duration < float("inf")
                except ValueError:
                    valid_duration = False
            elif line.startswith("#EXT-X-BYTERANGE:"):
                pending_range = line.partition(":")[2]
            elif not line.startswith("#") and not master:
                if valid_duration and first is None:
                    first = src.join(base, line), byte_window(pending_range, stage + "_segment"), encrypted
                    break
                valid_duration, pending_range = False, None
        if master:
            if variant is None:
                raise src.Reject(stage + ":no_uri")
            address, options = variant
            audio_group = options.get("AUDIO")
            audio = [a for a in renditions if a.get("TYPE") == "AUDIO" and a.get("GROUP-ID") == audio_group]
            if audio_group and not audio:
                raise src.Reject("audio:unlisted")
            playlist(address, "manifest")
            if audio:
                selected = next((a for a in audio if a.get("DEFAULT") == "YES"), audio[0])
                if selected.get("URI"):
                    playlist(src.join(base, selected["URI"]), "audio")
            return
        if first is None:
            raise src.Reject(stage + ":no_uri")
        target, window, uses_key = first
        label = "segment" if stage == "manifest" else "audio_segment"
        _, fragment = media(target, label, allowed, transport, ranged=window)
        if not uses_key and not sample_segment(fragment):
            raise src.Reject(label + ":media_prefix")

    playlist(url, "manifest", top=True)

def norm(text):
    text = re.sub(r"第[一二三四五六七八九十\d]+季|season\s*\d+|[（(]\s*\d{4}\s*[)）]", "",
                  str(text).casefold())
    return re.sub(r"[\W_]+", "", text)


def episodes(row):
    """Round robin sources: a long broken first line must not hide a second line."""
    groups = []
    names = str(row.get("vod_play_from") or "").split("$$$")
    for i, group in enumerate(str(row.get("vod_play_url") or "").split("$$$")[:32]):
        name = names[i] if i < len(names) else ""
        if TRIAL.search(name) or src.BLOCK.search(name):
            continue
        urls = []
        for episode in group.split("#")[:128]:
            label, sep, url = episode.partition("$")
            url = url.strip()
            if (sep and not TRIAL.search(label) and not src.BLOCK.search(label)
                    and src.norm_api(url) and urlsplit(url).path.lower().endswith(".m3u8")):
                urls.append(url)
        if urls:
            groups.append(urls)
    for batch in zip_longest(*groups):
        yield from (u for u in batch if u)


def search(api, word, transport=src.wire):
    root = src.origin(api)
    url = root + "/api.php/provide/vod/?ac=detail&wd=" + quote(word)
    try:
        _, data = src.fetch(url, allowed={root}, transport=transport)
        doc = src.parse_json(data)
        if (not isinstance(doc, dict) or str(doc.get("code")) != "1"
                or not isinstance(doc.get("list"), list)):
            raise src.Reject("shape")
        return doc["list"]
    except src.Reject as exc:
        raise src.Reject("search:" + str(exc)) from None
    except RecursionError:
        raise src.Reject("search:depth") from None


def result(start, why, api_alive=None):
    return {"play_ok": why == "ok", "why": why, "api_alive": api_alive,
            "latency_ms": round((time.monotonic() - start) * 1000)}


def check(site, allowed, transport=src.wire):
    start = time.monotonic()
    api_alive = matched = False
    last_error, failure, tried = "search:empty", None, set()
    for word in WORDS:
        if time.monotonic() - start > 50:
            break
        try:
            rows = search(site["api"], word, transport)
            api_alive = True
        except src.Reject as exc:
            last_error = str(exc)
            if last_error in ("search:http_403", "search:http_429"):
                break
            continue
        matches = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            name = str(row.get("vod_name") or "")
            labels = " ".join(str(row.get(k) or "") for k in ("vod_name", "type_name", "vod_class"))
            if src.BLOCK.search(labels) or TRIAL.search(labels) or norm(name) != norm(word):
                continue
            matched = True
            matches.append(episodes(row))
            if len(matches) == 8:
                break
        attempts = 0
        for batch in zip_longest(*matches):
            for url in batch:
                if not url or url in tried:
                    continue
                tried.add(url)
                attempts += 1
                try:
                    verify_play(url, allowed, transport)
                    return result(start, "ok", True)
                except src.Reject as exc:
                    failure = str(exc)
                if attempts >= 12 or time.monotonic() - start > 50:
                    break
            if attempts >= 12 or time.monotonic() - start > 50:
                break
    why = failure or ("search:no_m3u8" if matched else "search:no_match" if api_alive else last_error)
    return result(start, why, api_alive)


def candidates(pool):
    rows = pool.setdefault("cms", [])
    have = {src.key("cms", row["api"]) for row in rows}
    builtin = set()
    for sid, name, api in CANDIDATES:
        token = src.key("cms", api)
        builtin.add(token)
        src.register(pool, "cms", api, "builtin", name)
        if token not in have:
            rows.append({"id": sid, "name": name, "api": api})
            have.add(token)
    return builtin


def schedule(kind, active, pool, batch, revive_count, probe, transport):
    """Active + independent cold/pending budgets; discovery never grants approval."""
    field = "api" if kind == "cms" else "url"
    blocked, seen, jobs, pending, cold = Counter(), set(), [], [], []
    registry = pool.setdefault("registry", {})

    def add(row, where, target):
        url = row.get(field)
        if not url:
            if kind == "live" and where == "active" and row.get("page"):
                blocked["official_page"] += 1
            return
        k = src.key(kind, url)
        if k in seen:
            blocked["duplicate"] += 1
            return
        seen.add(k)
        if not src.norm_api(url):
            blocked["not_safe_https"] += 1
            return
        if src.access_params(url) or (kind == "live" and where != "active" and urlsplit(url).query):
            src.register(pool, kind, url, where)["status"] = "redacted"
            blocked["restricted_url"] += 1
            return
        if src.BLOCK.search(str(row.get("name", "")) + " " + str(row.get("group", ""))):
            blocked["blocked_label"] += 1
            return
        rec = src.register(pool, kind, url, where, row.get("name"))
        if where == "pool" and row.get("reviewed") is not True:
            rec["review"] = "pending"
            blocked["awaiting_review"] += 1
            return
        rec["review"] = "retained" if where in ("active", "revive") else "reviewed"
        target.append((k, row, where))

    for row in active:
        add(row, "active", jobs)
    for row in nurture.pick(kind, nurture.CAP):
        add(row, "revive", cold)
    for row in pool.get(kind, []):
        add(row, "pool", pending)
    pending.sort(key=lambda pair: (registry[pair[0]]["last_checked"] or "",
                                   registry[pair[0]]["fail_streak"], pair[0]))
    blocked["deferred"] += max(0, len(cold) - revive_count) + max(0, len(pending) - batch)
    jobs.extend(cold[:revive_count])
    jobs.extend(pending[:batch])

    def run(job):
        k, row, _ = job
        return probe(row, None, transport)

    counts = Counter()
    results = {}
    with ThreadPoolExecutor(WORKERS) as ex:
        for (k, row, origin), r in zip(jobs, ex.map(run, jobs)):
            rec = registry[k]
            r["previous_check"] = rec["last_checked"]
            r["inconclusive"] = bool(re.search(r"(?:^|:)(?:access_params|http_(?:401|403|429|451)|"
                                                r"unsupported|unsafe_ip|origin_denied|range_unproven)(?=$|:)", r["why"]))
            rec.update(last_checked=src.now(), latency_ms=r["latency_ms"],
                       status=("passed" if r["play_ok"] else "inconclusive"
                               if r["inconclusive"] else "failed"), reason=r["why"],
                       api_alive=r["api_alive"], play_ok=r["play_ok"])
            if r["play_ok"]:
                rec.update(last_passed=rec["last_checked"], fail_streak=0)
            elif not r["inconclusive"]:
                rec["fail_streak"] += 1
            counts[r["why"]] += 1
            results[k] = (row, origin, r)
    print(kind, "checked", len(jobs), "passed", counts["ok"],
          "inconclusive", sum(r["inconclusive"] for _, _, r in results.values()),
          "failed", sum(not r["play_ok"] and not r["inconclusive"] for _, _, r in results.values()),
          "skipped", {k: n for k, n in blocked.items() if n}, "reasons", dict(counts),
          "api_alive", sum(1 for _, _, r in results.values() if r["api_alive"]))
    for where in ("active", "pool", "revive"):
        rows = [r for _, stage, r in results.values() if stage == where]
        if rows:
            print(where, "checked", len(rows), "passed", sum(r["play_ok"] for r in rows),
                  "ms_min_max", min(r["latency_ms"] for r in rows), max(r["latency_ms"] for r in rows))
    return results


def persist(a, doc, pool, kind, events, measured):
    if a.dry:
        return
    for action, row, reason in events:
        if action == "revive":
            nurture.revive(kind, row)
        elif action == "touch":
            nurture.touch(kind, row, reason)
        else:
            nurture.bury(kind, row, reason)
    if a.pool:
        src.save(a.pool, src.candidate_snapshot(pool))
    if measured:
        doc["checked"] = time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())
        src.save(a.file, doc)


def update(doc, pool, *, builtin=True, transport=src.wire, batch=MAX_PENDING):
    sites, fail = doc["sites"], dict(doc.get("fail", {}))
    if builtin:
        candidates(pool)
    results = schedule("cms", sites, pool, batch, REVIVE, check, transport)
    keep, events = [], []
    for row in sites:
        sid = row["id"]
        k = src.key("cms", row["api"])
        if k in results:
            r = results[k][2]
            if r["play_ok"]:
                fail.pop(sid, None)
            elif not r["inconclusive"]:
                fail[sid] = fail.get(sid, 0) + 1
                if fail[sid] >= REMOVE_AFTER:
                    events.append(("bury", row, r["why"]))
                    fail.pop(sid)
                    continue
        keep.append(row)
    used = {row["id"] for row in sites}
    slots = MAX_TOTAL - sum(row.get("on", True) is not False for row in keep)
    for k, (row, origin, r) in results.items():
        if origin == "active":
            continue
        if not r["play_ok"]:
            if origin == "revive":
                events.append(("touch", row, r["why"]))
            continue
        if origin == "pool" and row.get("reviewed") is not True:
            pool["registry"][k]["status"] = "passed_awaiting_review"
            continue
        if slots <= 0:
            pool["registry"][k]["status"] = "wait_capacity"
            continue
        sid = re.sub("[^a-z0-9._-]", "", str(row.get("id") or "").lower())[:48]
        if not sid or sid in used:
            sid = "p" + k.split(":")[1][:16]
        if sid in used:
            pool["registry"][k]["status"] = "id_collision"
            continue
        used.add(sid)
        slots -= 1
        keep.append({"id": sid, "name": row.get("name") or "新站",
                     "api": src.origin(row["api"]), "on": True})
        fail.pop(sid, None)
        if origin == "revive":
            events.append(("revive", row, "ok"))
    if any(s.get("on", True) for s in sites) and not any(s.get("on", True) for s in keep):
        print("guard: would remove all enabled sites; preserving original list and counters")
        return [], results
    print("registered_cms", sum(k.startswith("cms:") for k in pool["registry"]))
    print("retained", len(keep), "waiting", sum(
        pool["registry"][k]["status"] == "wait_capacity" for k in results))
    doc.update(sites=keep, fail=fail)
    return events, results


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default="publish/sources.json")
    ap.add_argument("--pool")
    ap.add_argument("--candidates", action=argparse.BooleanOptionalAction, default=True)
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args(argv)
    start = time.monotonic()
    doc, pool = src.read(a.file), src.read(a.pool, {})
    if not doc:
        raise SystemExit("missing sources document")
    events, results = update(doc, pool, builtin=a.candidates)
    persist(a, doc, pool, "cms", events, results)
    for site in doc["sites"]:
        k = src.key("cms", site["api"])
        if k in results:
            r = results[k][2]
            print("active_site", re.sub("[^a-zA-Z0-9._-]", "", site["id"])[:48],
                  r["why"], "api_alive", r["api_alive"], "play_ok", r["play_ok"], "ms", r["latency_ms"])
    for sid, name, api in CANDIDATES:
        if a.candidates and sid in ("hnzy", "mdzy"):
            k = src.key("cms", api)
            if k in results:
                r = results[k][2]
                print(sid, "reason", r["why"], "api_alive", r["api_alive"],
                      "play_ok", r["play_ok"], "ms", r["latency_ms"])
            else:
                print(sid, "not_measured")
    print("elapsed_s", round(time.monotonic() - start, 3), "dry", a.dry)


if __name__ == "__main__":
    main()
