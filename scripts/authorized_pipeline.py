#!/usr/bin/env python3
"""Authorized-only source discovery and staged health maintenance.

No production writes. No credentials, access-control bypass or arbitrary media proxy.
Existing client JSON and legacy pool files are read-only inputs.
"""
import argparse
import collections
import copy
import hashlib
import ipaddress
import json
import pathlib
import re
import socket
import subprocess
import tempfile
import urllib.error
import urllib.parse as U
import urllib.request as R
from datetime import datetime, timezone, timedelta

ORIGIN = "https://appassets.androidplatform.net"
MAX_BODY = 8 * 1024 * 1024
MAX_MANIFEST = 512 * 1024
KINDS = ("cms", "live")


def now():
    return datetime.now(timezone.utc)


def read(path):
    return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, indent=2, sort_keys=True) + "\n"


def write(path, obj):
    p = pathlib.Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=p.parent, delete=False) as f:
        f.write(dump(obj))
        tmp = pathlib.Path(f.name)
    tmp.replace(p)


def sha(obj):
    return hashlib.sha256(dump(obj).encode()).hexdigest()


def normalize(raw, kind):
    if not isinstance(raw, str):
        raise ValueError("not a URL")
    p = U.urlsplit(raw.strip())
    if p.scheme not in ("https", "http") or not p.hostname or p.username or p.password or p.fragment or p.port not in (None, 80, 443):
        raise ValueError("invalid public URL")
    if p.query:
        raise ValueError("persistent inputs must not contain query credentials")
    path = p.path
    if kind == "cms":
        path = re.sub(r"/api\.php/provide/vod/?$", "", path.rstrip("/"))
        if path:
            raise ValueError("client requires CMS root URL")
        path = ""
        if p.scheme != "https":
            raise ValueError("CMS requires HTTPS")
    return U.urlunsplit((p.scheme, p.netloc.lower(), path, "", ""))


def identity(kind, url):
    return kind + ":" + hashlib.sha256(url.encode()).hexdigest()[:24]


def candidate(kind, item):
    field = "api" if kind == "cms" else "url"
    url = normalize(item[field], kind)
    return {"kind": kind, "url": url, "name": str(item.get("name") or url)[:100],
            "group": str(item.get("group") or "其他")[:80]}


def strip_comments(s):
    # Tokenize string literals before removing comments/trailing commas.
    return re.sub(r'"(?:\\.|[^"\\])*"|//[^\r\n]*|/\*[\s\S]*?\*/,?|,\s*(?=[}\]])',
                  lambda m: m[0] if m[0].startswith('"') else " ", s)


def parse_feed(body, fmt):
    if fmt == "m3u":
        name = None
        for line in body.splitlines():
            line = line.strip()
            if line.startswith("#EXTINF:"):
                name = line.rsplit(",", 1)[-1]
            elif name and line and not line.startswith("#"):
                yield "live", {"name": name, "url": line}
                name = None
        return
    data = json.loads(strip_comments(body) if fmt == "tvbox" else body)
    if fmt == "tvbox":
        for item in data.get("sites", []):
            if isinstance(item, dict) and item.get("type") in (1, "1") and "/api.php/provide/vod" in str(item.get("api", "")):
                yield "cms", item
        # Nested catalogs must be individually approved as feeds, never blindly followed.
    elif fmt == "json":
        for kind, key in (("cms", "cms"), ("live", "live")):
            for item in data.get(key, []):
                if isinstance(item, dict):
                    yield kind, item
    else:
        raise ValueError("unsupported feed format")


class NoRedirect(R.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch(url, hosts, limit=MAX_MANIFEST, ranged=False):
    # TLS verification is on; no environment proxy; validate every redirect.
    opener = R.build_opener(R.ProxyHandler({}), NoRedirect())
    for _ in range(4):
        p = U.urlsplit(url)
        if p.scheme != "https" or p.hostname not in hosts or p.username or p.password or p.port not in (None, 443):
            raise ValueError("unapproved HTTPS destination")
        addresses = socket.getaddrinfo(p.hostname, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
            raise ValueError("non-public destination")
        headers = {"Origin": ORIGIN, "User-Agent": "LiteFlix-AuthorizedHealth/1.0"}
        if ranged:
            headers["Range"] = "bytes=0-" + str(limit - 1)
        try:
            with opener.open(R.Request(url, headers=headers), timeout=8) as resp:
                body = resp.read(limit + 1)
                if len(body) > limit:
                    raise ValueError("response exceeds bound")
                return resp.geturl(), dict((k.lower(), v) for k, v in resp.headers.items()), body
        except urllib.error.HTTPError as e:
            if e.code not in (301, 302, 303, 307, 308) or not e.headers.get("Location"):
                raise
            url = U.urljoin(url, e.headers["Location"])
    raise ValueError("redirect limit")


def cors(headers):
    return headers.get("access-control-allow-origin", "").strip() in ("*", ORIGIN)


def approval_map(policy, at):
    result = {}
    for a in policy["approvals"]:
        if not a.get("approved_by") or not a.get("rights") or not a.get("evidence_url") or not a.get("expires"):
            raise ValueError("missing explicit approval evidence")
        if U.urlsplit(a["evidence_url"]).scheme != "https":
            raise ValueError("evidence must use HTTPS")
        if datetime.fromisoformat(a["expires"]).astimezone(timezone.utc) <= at:
            continue
        c = candidate(a["kind"], a)
        if c["kind"] not in KINDS or not a.get("media_hosts"):
            raise ValueError("approval needs media hosts")
        if c["kind"] == "cms" and not (a.get("catalog_authorized") is True and a.get("sample_title") and a.get("sample_id")):
            raise ValueError("CMS needs catalog authorization and exact licensed sample")
        if c["kind"] == "live" and not a.get("channel_authorized") is True:
            raise ValueError("live needs channel authorization")
        key = identity(c["kind"], c["url"])
        if key in result:
            raise ValueError("duplicate approval")
        result[key] = a
    return result


def merge(registry, c, origin, at):
    key = identity(c["kind"], c["url"])
    e = registry.setdefault(key, {**c, "first_seen": at, "origins": [], "status": "pending",
                                 "passes": 0, "fail_streak": 0, "last_checked": None})
    if origin not in e["origins"]:
        e["origins"].append(origin)
    return key


def schedule(registry, approvals, active, quotas):
    result = []
    for kind in KINDS:
        eligible = [(k, e) for k, e in registry.items() if k in approvals and e["kind"] == kind]
        order = lambda pair: (pair[1].get("last_checked") or "", pair[0])
        for label, pred in (
            ("active", lambda k,e: k in active and e["status"] not in ("quarantine", "degraded")),
            ("new", lambda k,e: k not in active and e["status"] in ("pending", "testing")),
            ("recovery", lambda k,e: (k in active and e["status"] in ("quarantine", "degraded")) or
             (k not in active and e["status"] not in ("pending", "testing")))):
            result.extend(k for k,e in sorted((p for p in eligible if pred(*p)), key=order)[:quotas[label]])
    return result


def decode_segments(blobs):
    # Offline decoder: only TS bytes that passed bounded authorized fetches.
    if len(blobs) < 2 or any(len(b) < 188 or b[0] != 0x47 for b in blobs):
        return None
    with tempfile.TemporaryDirectory() as d:
        p = pathlib.Path(d) / "sample.ts"
        p.write_bytes(b"".join(blobs))
        try:
            meta = subprocess.run(["ffprobe", "-v", "error", "-protocol_whitelist", "file",
                                   "-f", "mpegts", "-select_streams", "v:0", "-show_entries",
                                   "stream=width,height,codec_name", "-of", "json", str(p)],
                                  capture_output=True, timeout=15, check=True)
            stream = json.loads(meta.stdout)["streams"][0]
            dec = subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-protocol_whitelist", "file",
                                  "-f", "mpegts", "-i", str(p), "-map", "0:v:0", "-t", "8",
                                  "-progress", "pipe:1", "-nostats", "-f", "null", "-"], capture_output=True, timeout=20)
            frames = [int(v) for v in re.findall(rb"(?m)^frame=(\d+)$", dec.stdout)]
            if dec.returncode == 0 and frames and max(frames) > 0 and stream.get("width") and stream.get("height"):
                return stream
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, IndexError):
            pass
    return None


def inspect_hls(url, hosts, get=fetch, decoder=decode_segments, depth=0):
    if depth >= 3:
        return {"state": "pending", "reason": "manifest_depth"}
    final, h, body = get(url, hosts)
    lines = [line.strip() for line in body.decode("utf-8-sig").splitlines() if line.strip()]
    if not lines or lines[0] != "#EXTM3U":
        return {"state": "failed", "reason": "invalid_manifest"}
    if not cors(h):
        return {"state": "pending", "reason": "cors_missing"}
    if any(l.startswith(("#EXT-X-KEY", "#EXT-X-SESSION-KEY", "#EXT-X-MAP", "#EXT-X-BYTERANGE", "#EXT-X-MEDIA:")) for l in lines):
        return {"state": "pending", "reason": "unsupported_manifest_feature"}
    if any(l.startswith("#EXT-X-STREAM-INF:") for l in lines):
        variants = {}
        for i,line in enumerate(lines):
            if not line.startswith("#EXT-X-STREAM-INF:"):
                continue
            if i+1 >= len(lines) or lines[i+1].startswith("#"):
                return {"state":"pending","reason":"invalid_variant"}
            size = re.search(r"RESOLUTION=(\d{1,5})x(\d{1,5})",line)
            pixels = int(size[1])*int(size[2]) if size else 0
            variants[U.urljoin(final,lines[i+1])] = pixels
        ranked = sorted(variants,key=variants.get,reverse=True)
        selected = ranked
        if len(ranked)>4:
            selected = [ranked[0]]
            for target in (1920*1080,1280*720,0):
                selected.append(min((v for v in ranked if v not in selected),
                                    key=lambda v:abs(variants[v]-target)))
        results = []
        for v in selected:
            try:
                results.append(inspect_hls(v,hosts,get,decoder,depth+1))
            except (OSError, ValueError, KeyError):
                results.append({"state":"pending","reason":"variant_unreachable"})
        complete = len(selected)==len(ranked) and all(r["state"]=="passed" for r in results)
        return {"state":"passed" if complete else "pending",
                "reason":"variants" if len(selected)==len(ranked) else "partial_variants",
                "variant_count":len(ranked),"variants":results,
                "decoded":[s for r in results for s in r.get("decoded",[])]}
    segments = [l for l in lines if not l.startswith("#")]
    if len(segments) < 2:
        return {"state": "pending", "reason": "insufficient_segments"}
    blobs = []
    for seg in segments[:2]:
        _, sh, b = get(U.urljoin(final, seg), hosts, MAX_BODY)
        if not cors(sh):
            return {"state": "pending", "reason": "segment_cors_missing"}
        blobs.append(b)
    decoded = decoder(blobs)
    if not decoded:
        return {"state": "pending", "reason": "decode_unconfirmed"}
    if decoded.get("codec_name") not in ("h264",):
        return {"state": "pending", "reason": "client_codec_unconfirmed", "decoded": [decoded]}
    return {"state": "passed", "reason": "bounded_decode", "decoded": [decoded]}


def probe(e, a, get=fetch, decoder=decode_segments):
    hosts = set(a["media_hosts"])
    start = now()
    try:
        url = e["url"]
        if e["kind"] == "cms":
            hosts.add(U.urlsplit(url).hostname)
            q = U.urlencode({"ac": "detail", "wd": a["sample_title"]})
            _, h, b = get(url + "/api.php/provide/vod/?" + q, hosts)
            if not cors(h):
                return {"state": "pending", "reason": "api_cors_missing"}
            data = json.loads(b)
            matches = [i for i in data.get("list", []) if str(i.get("vod_id")) == str(a["sample_id"]) and i.get("vod_name") == a["sample_title"]]
            if len(matches) != 1:
                return {"state": "pending", "reason": "licensed_sample_not_matched"}
            # Only exact approved sample URL, not every result returned by a CMS.
            sample = a.get("sample_media")
            if not sample:
                return {"state": "pending", "reason": "sample_media_not_approved"}
            found = [p.split("$",1)[-1].strip() for g in str(matches[0].get("vod_play_url","")).split("$$$") for p in g.split("#")]
            if sample not in found:
                return {"state": "pending", "reason": "sample_media_not_matched"}
            url = sample
        if U.urlsplit(url).scheme != "https":
            return {"state": "pending", "reason": "http_client_compatibility"}
        r = inspect_hls(url, hosts, get, decoder)
    except urllib.error.HTTPError as ex:
        r = {"state": "pending" if ex.code in (401,403,429,451) or ex.code >= 500 else "failed", "reason": "http_" + str(ex.code)}
    except (OSError, ValueError, UnicodeError, KeyError):
        r = {"state": "pending", "reason": "network_or_policy"}
    r["latency_ms"] = round((now()-start).total_seconds()*1000)
    return r


def update(e, result, at):
    e["last_checked"] = at.isoformat()
    e["last_result"] = result
    state = result["state"]
    if state == "passed":
        prior = e.get("last_passed")
        if not prior or at - datetime.fromisoformat(prior) >= timedelta(hours=12):
            e["passes"] += 1
            e["last_passed"] = at.isoformat()
        e["fail_streak"] = 0
        e["status"] = "active" if e["passes"] >= 2 else "testing"
    elif state == "failed":
        prior = e.get("last_failure")
        if not prior or at - datetime.fromisoformat(prior) >= timedelta(hours=12):
            e["fail_streak"] += 1
            e["last_failure"] = at.isoformat()
        e["passes"] = 0
        e["last_passed"] = None
        e["status"] = "quarantine" if e["fail_streak"] >= 3 else "degraded"
    else:
        # Policy, rate limit, TLS/network and compatibility are not evidence of source death.
        e["passes"] = 0
        e["last_passed"] = None
        if e["status"] != "quarantine":
            e["status"] = "degraded" if e["status"] == "active" else "pending"
    latency = result.get("latency_ms", 0)
    e["score"] = max(0, min(100, 35 * min(e["passes"], 2) + (30 if state == "passed" else 0) - 15 * e["fail_streak"] - min(15, latency // 1000)))


def run(args):
    at = now()
    timestamp = at.isoformat()
    src, live = read(args.sources), read(args.live)
    policy = read(args.policy)
    approvals = approval_map(policy, at)
    root = pathlib.Path(args.state)
    reg_file = root / "registry.json"
    reg = read(reg_file)["entries"] if reg_file.exists() else {}
    previous = read(root / "report.json") if (root / "report.json").exists() else {}
    before = set(reg)
    approval_keys = set(approvals)
    active = set()
    for kind, doc, field in (("cms", src, "sites"), ("live", live, "channels")):
        for item in doc[field]:
            try:
                k = merge(reg, candidate(kind, item), "existing", timestamp)
                active.add(k)
            except (KeyError, ValueError):
                continue
    for kind in KINDS:
        # Preserve historical candidates/养源 records as unverified; never fetch absent approval.
        for path in (args.pool, args.nurture):
            if pathlib.Path(path).exists():
                for item in read(path).get(kind, []):
                    try:
                        merge(reg, candidate(kind, item), pathlib.Path(path).name, timestamp)
                    except (KeyError, ValueError):
                        continue
    for k, a in approvals.items():
        merge(reg, candidate(a["kind"], a), "approved_manifest", timestamp)
    errors = []
    if not args.offline:
        for feed in policy["feeds"]:
            if not feed.get("approved_by") or not feed.get("evidence_url") or not feed.get("expires") or U.urlsplit(feed["evidence_url"]).scheme != "https":
                raise ValueError("feed requires explicit approval")
            if datetime.fromisoformat(feed["expires"]).astimezone(timezone.utc) <= at:
                continue
            try:
                url = normalize(feed["url"], "live")
                _, _, b = fetch(url, {U.urlsplit(url).hostname})
                for kind, item in parse_feed(b.decode("utf-8-sig"), feed["format"]):
                    try:
                        merge(reg, candidate(kind, item), feed["name"], timestamp)
                    except (KeyError, ValueError):
                        continue
            except (OSError, ValueError, KeyError):
                errors.append(feed["name"])
    selected = schedule(reg, approvals, active, policy["quotas"])
    tested = []
    if not args.offline:
        for k in selected:
            e = reg[k]
            update(e, probe(e, approvals[k]), at)
            tested.append(k)
    # Stage additive changes only. Keep all production entries including special CMS kind, pages, order and unknown fields.
    proposed_src, proposed_live = copy.deepcopy(src), copy.deepcopy(live)
    new = []
    quarantined = []
    for k, e in sorted(reg.items(), key=lambda p: (-p[1].get("score",0), p[0])):
        if k not in approval_keys:
            continue
        if k in active:
            if e["status"] == "quarantine":
                quarantined.append(k)  # owner reviews; never auto-remove a legacy line
            continue
        if e["status"] != "active" or not e.get("last_checked") or at - datetime.fromisoformat(e["last_checked"]) > timedelta(hours=48):
            continue
        a = approvals[k]
        if e["kind"] == "cms":
            proposed_src["sites"].append({"id": "auth-" + k.split(":")[1], "name": a["name"], "api": e["url"], "on": True})
        else:
            proposed_live["channels"].append({"name": a["name"], "group": a.get("group","其他"), "url": e["url"]})
        new.append(k)
    # Fail closed on collisions rather than silently replacing established identity.
    ids = [s["id"] for s in proposed_src["sites"]]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate site id")
    def stats(kind):
        entries = {k:e for k,e in reg.items() if e["kind"] == kind}
        def n(keys): return sum(k in entries for k in keys)
        return {"registry_unique": len(entries), "new_registry": n(set(reg)-before), "approved": n(approval_keys),
                "registered_existing_unique": n(active), "tested_this_run": n(tested),
                "decode_pass_this_run": sum(entries[k]["last_result"]["state"]=="passed" for k in tested if k in entries) if n(tested) else None,
                "probe_failed_this_run": sum(entries[k]["last_result"]["state"]=="failed" for k in tested if k in entries) if n(tested) else None,
                "reason_counts": dict(collections.Counter(entries[k]["last_result"]["reason"] for k in tested if k in entries)),
                "decode_4k_sample_count": sum(any(s.get("width",0)>=3840 and s.get("height",0)>=2160 for s in entries[k]["last_result"].get("decoded",[])) for k in tested if k in entries) if n(tested) else None,
                "quarantined": sum(e["status"]=="quarantine" for e in entries.values()),
                "status_counts": dict(collections.Counter(e["status"] if k in approval_keys else "authorization_pending" for k,e in entries.items())),
                "pending_or_unapproved": sum(k not in approval_keys or e["status"]!="active" for k,e in entries.items()),
                "staged_additions": n(new), "device_playback_verified": None}
    report = {"as_of": timestamp, "source_ref": getattr(args, "source_ref", None), "offline": args.offline, "cms": stats("cms"), "live": stats("live"),
              "production_sites": len({s["id"] for s in src["sites"]}),
              "production_live_direct_urls": len({c["url"] for c in live["channels"] if c.get("url")}),
              "live_channel_names": len({c["name"] for c in live["channels"]}),
              "official_page_only": sum(bool(c.get("page")) and not c.get("url") for c in live["channels"]),
              "feed_errors": errors, "quarantine_review": quarantined, "previous_as_of": previous.get("as_of"),
              "production_changed": False, "device_playback_verified": None,
              "priorities": ["P0: obtain rights evidence for unapproved sources" if not approval_keys else "P1: review authorization and device acceptance",
                             "P1: investigate failed/degraded samples without bypassing access restrictions",
                             "P2: review staged proposal before any production change"]}
    report["production_delta"] = {k: report[k]-previous[k] for k in ("production_sites","production_live_direct_urls","live_channel_names","official_page_only") if isinstance(previous.get(k),int)}
    report["delta"] = {kind: {k: v - previous[kind][k] for k,v in report[kind].items()
                              if isinstance(v,int) and isinstance(previous.get(kind,{}).get(k),int)} for kind in KINDS}
    print(dump(report), end="")
    if args.dry:
        return
    # Snapshot both inputs and proposed pair together before publishing any staged output.
    snapshot = {"created": timestamp, "sources": src, "live": live}
    snapshot["digest"] = sha(snapshot)
    write(root / "snapshot.json", snapshot)
    write(root / "proposal.json", {"base_digest": snapshot["digest"], "sources": proposed_src, "live": proposed_live})
    write(reg_file, {"entries": reg, "updated": timestamp})
    write(root / "report.json", report)


def rollback(state):
    root = pathlib.Path(state)
    snapshot = read(root / "snapshot.json")
    digest = snapshot.pop("digest")
    if sha(snapshot) != digest:
        raise ValueError("snapshot checksum mismatch")
    write(root / "proposal.json", {"base_digest": digest, "sources": snapshot["sources"], "live": snapshot["live"]})


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--sources", default="sources.json")
    p.add_argument("--live", default="live.json")
    p.add_argument("--pool", default="candidates.json")
    p.add_argument("--nurture", default="nurture.json")
    p.add_argument("--policy", default="config/authorized_upstreams.json")
    p.add_argument("--source-ref", help="Git commit SHA of read-only production inputs")
    p.add_argument("--state", default="source-state")
    p.add_argument("--dry", action="store_true")
    p.add_argument("--offline", action="store_true", help="no network calls")
    p.add_argument("--rollback", action="store_true", help="restore staged proposal only")
    args = p.parse_args()
    if args.rollback:
        if args.dry:
            p.error("rollback writes staged proposal; incompatible with dry")
        rollback(args.state)
    else:
        run(args)


if __name__ == "__main__":
    main()
