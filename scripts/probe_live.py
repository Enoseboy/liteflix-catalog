#!/usr/bin/env python3
"""Live channels: one normalized name, one direct URL or one official page."""
import argparse
import re
import sys
import time
from collections import defaultdict

if __name__ == "__main__":
    sys.dont_write_bytecode = True

if __package__:
    from . import probe_sources as shared
else:
    import probe_sources as shared

src = shared.src
DROP_AFTER = 7
MAX_POOL = 120
REVIVE = 25
MAX_TOTAL = 150


def nkey(name):
    return re.sub(r"[\s\-_·|]", "", str(name or "")).casefold().replace("纪录", "记录")


def probe(ch, allowed, transport=src.wire):
    start = time.monotonic()
    try:
        shared.verify_play(ch["url"], allowed, transport)
        return shared.result(start, "ok")
    except src.Reject as exc:
        return shared.result(start, str(exc))


def update(doc, pool, *, transport=src.wire, batch=MAX_POOL):
    primary, fail = {}, dict(doc.get("fail", {}))
    for row in doc["channels"]:
        name = nkey(row["name"])
        if name in primary:
            # A pre-existing duplicate is a backup, not another visible channel.
            if row.get("page"):
                row, primary[name] = primary[name], row
            if row.get("url") and row["url"] != primary[name].get("url"):
                src.register(pool, "live", row["url"], "duplicate")
                if not any(x.get("url") == row["url"] for x in pool.setdefault("live", [])):
                    pool["live"].append({**row, "reviewed": True})
            continue
        primary[name] = row
    results = shared.schedule("live", list(primary.values()), pool, set(), batch,
                              REVIVE, probe, transport)
    alternatives, events = defaultdict(list), []
    for k, (row, source, result) in results.items():
        if source == "active":
            continue
        if result["play_ok"]:
            alternatives[nkey(row["name"])].append((row, source, k))
        elif source == "revive":
            events.append(("touch", row, result["why"]))

    def take(name):
        row, source, k = min(alternatives[name], key=lambda x: results[x[2]][2]["latency_ms"])
        if source == "revive":
            events.append(("revive", row, "ok"))
        return row

    keep = []
    today = src.now()[:10]
    replaced = 0
    for name, row in primary.items():
        label = row["name"]
        if not row.get("url"):
            keep.append(row)
            continue
        key = src.key("live", row["url"])
        if key not in results:
            keep.append(row)
            continue
        result = results[key][2]
        if result["play_ok"]:
            fail.pop(label, None)
        elif alternatives[name] and not result["inconclusive"]:
            backup = take(name)
            # Keep the original channel label/group and remember the displaced route.
            if not any(x.get("url") == row["url"] for x in pool.setdefault("live", [])):
                pool["live"].append({**row, "reviewed": True})
            row = {"name": label, "group": row["group"], "url": backup["url"]}
            fail.pop(label, None)
            replaced += 1
        elif not result["inconclusive"]:
            previous = result["previous_check"] or doc.get("checked") or ""
            if previous[:10] != today or not fail.get(label):
                fail[label] = fail.get(label, 0) + 1
            if fail[label] >= DROP_AFTER:
                events.append(("bury", row, result["why"]))
                fail.pop(label)
                continue
        keep.append(row)

    for name, backups in alternatives.items():
        if not name or name in primary:
            continue
        if len(keep) >= MAX_TOTAL:
            for _, _, k in backups:
                pool["registry"][k]["status"] = "wait_capacity"
            continue
        row = take(name)
        fail.pop(row["name"], None)
        keep.append({"name": row["name"], "group": row.get("group") or "其他", "url": row["url"]})
    names = {ch["name"] for ch in keep if ch.get("url")}
    doc.update(channels=keep, fail={n: v for n, v in fail.items() if n in names})
    print("unique_projection", len(keep), "replaced", replaced,
          "official_pages", sum(not row.get("url") for row in keep))
    return events, results


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default="publish/live.json")
    ap.add_argument("--pool")
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args(argv)
    start = time.monotonic()
    doc, pool = src.read(a.file), src.read(a.pool, {})
    if not doc:
        raise SystemExit("missing live document")
    events, results = update(doc, pool)
    shared.persist(a, doc, pool, "live", events, results)
    print("elapsed_s", round(time.monotonic() - start, 3), "dry", a.dry)


if __name__ == "__main__":
    main()
