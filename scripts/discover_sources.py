#!/usr/bin/env python3
"""Collect public metadata; an upstream never grants permission to probe or publish."""
import argparse
import hashlib
import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
import tempfile
import time
from collections import Counter, deque
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qsl, quote, unquote, urljoin, urlsplit

UA = ("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36")
ORIGIN = "https://appassets.androidplatform.net"
MAX_BYTES = 8 * 1024 * 1024
RAW = "https://raw.githubusercontent.com/"
UPSTREAMS = [
    *[("cluntop/" + f, RAW + "cluntop/tvbox/main/" + f + ".json")
      for f in ("box", "fun", "jsm", "aa")],
    *[("xing/" + f, RAW + "xingheyewang/tvbox-config/main/output/" + f + ".json")
      for f in ("single", "multi")],
    ("box/m.json", RAW + "liu673cn/box/main/m.json"),
    ("gao/js.json", RAW + "gaotianliuyun/gao/master/js.json"),
    ("YanG/Gather.m3u", RAW + "YanG-1989/m3u/main/Gather.m3u"),
    ("aptv/iptv.m3u", RAW + "Kimentanm/aptv/master/m3u/iptv.m3u"),
    ("iptv-org/cn.m3u", "https://iptv-org.github.io/iptv/countries/cn.m3u"),
    ("fanmingming/ipv6.m3u", RAW + "fanmingming/live/main/tv/m3u/ipv6.m3u"),
]
BLACK_HOSTS = {"0472.org"}
BLOCK = re.compile(
    r"成人|色情|情色|伦理|主播|自拍|偷拍|短片|成人视频|裸体|写真|赌场|博彩|三级片|福利姬|里番|无码|"
    r"porn|hentai|xxx|nsfw|adult|(?:^|[^a-z])(?:sex|av|18禁|18\+)(?:$|[^a-z])", re.I)
CRAWLER = re.compile(r"csp_|(?:^|[/.:])(?:jar|js|py)(?=$|[^a-z0-9_])", re.I)
CH_NAME = re.compile(
    r"CCTV|央视|卫视|凤凰|CGTN|中国|北京|上海|东方|湖南|浙江|江苏|广东|深圳|四川|山东|湖北|"
    r"河南|河北|黑龙江|辽宁|吉林|安徽|福建|江西|重庆|天津|陕西|山西|云南|贵州|广西|海南|甘肃|"
    r"青海|宁夏|新疆|西藏|内蒙古|东南|海峡|大湾区|纪实|纪录|少儿|戏曲|体育|影视|新闻", re.I)

# Public probes send no secrets and do not replay signed/credential-bearing media URLs.
SENSITIVE = re.compile(
    r"^(?:.*(?:secret|token|signature|password|credential|api[_-]?key|authorization)|"
    r"(?:x-amz-.+|x-goog-.+|auth(?:[_-]?key)?|key|sig|sign|_upt|session|sessid|username|"
    r"expires|wssecret|wstime|hdntl|hdnea|policy|cookie|jwt|pwd|pass|user|p))$", re.I)
SENSITIVE_PATH = re.compile(
    r"(?:^|/)(?:access[_-]?token|credentials?|password|secret|token|auth|login|"
    r"private|license|widevine|playready|fairplay)(?:/|[=:]|$)", re.I)


class Reject(Exception):
    """Only low-cardinality reason codes; never include remote data or signed URLs."""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def read(path, fallback=None):
    if not path or not Path(path).exists():
        return fallback
    with open(path, encoding="utf-8-sig") as f:
        return json.load(f)  # malformed previous state must stop the write


def save(path, data):
    with tempfile.NamedTemporaryFile("w", dir=Path(path).parent, encoding="utf-8",
                                     delete=False) as f:
        tmp = f.name
        try:
            json.dump(data, f, ensure_ascii=False, indent=1, allow_nan=False)
            f.write("\n")
            f.flush()
        except Exception:
            f.close()
            os.unlink(tmp)
            raise
    try:
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def decode(body):
    try:
        return body.decode("utf-8-sig")
    except UnicodeError:
        return body.decode("gb18030")


def parse_json(body):
    for codec in ("utf-8-sig", "gb18030"):
        try:
            s = body.decode(codec)
            try:
                return json.loads(s)
            except json.JSONDecodeError:
                return json.loads("\n".join(line for line in s.splitlines()
                                            if not line.lstrip().startswith("//")))
        except (ValueError, UnicodeError):
            pass
    raise Reject("json")


def public_ip(raw):
    addr = ipaddress.ip_address(raw)
    if (not addr.is_global or addr.is_multicast or addr.is_reserved or
            (addr.version == 6 and (addr.ipv4_mapped or addr.sixtofour or addr.teredo
                                   or addr.is_site_local or not raw.startswith(("2", "3"))))):
        raise Reject("unsafe_ip")


def origin(url):
    if not isinstance(url, str) or not url or len(url) > 4096 or re.search(r"[\x00-\x20\\\x7f]", url):
        raise Reject("url")
    try:
        p = urlsplit(url)
        host, port = (p.hostname or "").rstrip("."), p.port
        if (p.scheme != "https" or not host or "@" in p.netloc or "%" in p.netloc
                or p.fragment or port == 0 or p.netloc.endswith(":")):
            raise Reject("url")
        try:
            public_ip(host)
            if ":" in host:
                host = "[" + host + "]"
        except ValueError:
            host = host.encode("idna").decode("ascii").lower()
            if ("." not in host or host.endswith((".localhost", ".local", ".internal", ".home.arpa"))
                    or re.fullmatch(r"(?:0x[a-f0-9]+|[0-9]+)(?:\.(?:0x[a-f0-9]+|[0-9]+))*", host)
                    or not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                               for label in host.split("."))):
                raise Reject("host")
        if BLOCK.search(host) or any(host == h or host.endswith("." + h) for h in BLACK_HOSTS):
            raise Reject("blacklist")
        return "https://" + host + ((":%d" % port) if port and port != 443 else "")
    except (ValueError, UnicodeError):
        raise Reject("url") from None


def norm_api(u):
    try:
        return origin(u)
    except Reject:
        return None


def wire(url, headers, limit, timeout):
    """Connect to a validated numeric address, retain TLS hostname/SNI; no proxy/redirect magic."""
    host = urlsplit(origin(url))
    p = urlsplit(url)
    addrs = socket.getaddrinfo(host.hostname, host.port or 443, type=socket.SOCK_STREAM)
    for _, _, _, _, address in addrs:
        public_ip(address[0])
    if not addrs:
        raise Reject("dns")

    def pinned(*args, **kwargs):
        for family, kind, proto, _, address in addrs[:3]:
            sock = socket.socket(family, kind, proto)
            sock.settimeout(timeout)
            try:
                sock.connect(address)
                return sock
            except OSError:
                sock.close()
        raise Reject("connect")

    conn = http.client.HTTPSConnection(host.hostname, host.port, timeout=timeout,
                                       context=ssl.create_default_context())
    conn._create_connection = pinned
    try:
        path = (p.path or "/") + ("?" + p.query if p.query else "")
        conn.request("GET", quote(path, safe="/:?&=%@!$'()*+,;~"), headers=headers)
        r = conn.getresponse()
        h = {k.lower(): v for k, v in r.getheaders()}
        if len(r.headers.get_all("Access-Control-Allow-Origin", [])) > 1:
            raise Reject("cors")
        return r.status, h, r.read(limit) if r.status in (200, 206) else b""
    finally:
        conn.close()


def access_params(url):
    parsed = urlsplit(url)
    path = unquote(parsed.path)
    try:
        pairs = parse_qsl(parsed.query, keep_blank_values=True, max_num_fields=32)
    except ValueError:
        return True
    return bool(SENSITIVE_PATH.search(path) or re.search(r"(?:^|/)[A-Za-z0-9_-]{40,}(?:/|$)", path)
                or any(SENSITIVE.fullmatch(k) or len(v) > 160 for k, v in pairs))


def fetch(url, *, allowed, transport=wire, media=False, ranged=False,
          limit=MAX_BYTES, timeout=10):
    headers = {"User-Agent": UA, "Accept": "*/*", "Accept-Language": "zh-CN,zh;q=0.9"}
    if media:
        headers["Origin"] = ORIGIN
    window = (0, 1023) if ranged is True else ranged or None
    if window:
        headers["Range"] = "bytes=%d-%d" % window
    seen = set()
    for _ in range(5):
        root = origin(url)
        if allowed is not None and root not in allowed:
            raise Reject("origin_denied")
        if access_params(url):
            raise Reject("access_params")
        if url in seen:
            raise Reject("redirect_loop")
        seen.add(url)
        try:
            read_limit = window[1] - window[0] + 1 if window else limit + 1
            status, h, data = transport(url, headers, read_limit, timeout)
        except ssl.SSLError:
            raise Reject("tls") from None
        except socket.gaierror:
            raise Reject("dns") from None
        except TimeoutError:
            raise Reject("timeout") from None
        except (OSError, http.client.HTTPException, ValueError, UnicodeError):
            raise Reject("network") from None
        h = {k.lower(): v for k, v in h.items()}
        redirect = status in (301, 302, 303, 307, 308)
        if window and status == 416:
            raise Reject("range_unproven")
        if not redirect and status not in ((200, 206) if ranged else (200,)):
            raise Reject("http_%s" % status)
        if media and h.get("access-control-allow-origin") not in ("*", ORIGIN):
            raise Reject("cors")
        if redirect:
            if not h.get("location"):
                raise Reject("redirect")
            url = join(url, h["location"])
            continue
        if window:
            start, end = window
            value = h.get("content-range", "")
            span = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+|\*)", value)
            if status != 206 or not span:
                raise Reject("range_unproven")
            begin, last = map(int, span.groups()[:2])
            total = span[3]
            if (begin != start or not begin <= last <= end or len(data) != last - begin + 1
                    or (total != "*" and (int(total) <= last or last != min(end, int(total) - 1)))):
                raise Reject("range_unproven")
        elif len(data) > limit:
            raise Reject("oversize")
        return url, data
    raise Reject("redirect_limit")


def join(base, ref):
    try:
        return urljoin(base, ref)
    except ValueError:
        raise Reject("url") from None


def key(kind, url):
    value = norm_api(url) if kind == "cms" else url
    if kind == "live" and norm_api(url):
        p = urlsplit(url)
        value = norm_api(url) + (p.path or "/") + (("?" + p.query) if p.query else "")
    return kind + ":" + hashlib.sha256(str(value or url).encode("utf-8")).hexdigest()


def register(pool, kind, url, repo, name=None):
    rec = pool.setdefault("registry", {}).setdefault(key(kind, url), {
        "first_seen": now(), "last_checked": None, "last_passed": None,
        "fail_streak": 0, "status": "discovered", "latency_ms": None, "source_repos": []})
    if repo not in rec["source_repos"]:
        rec["source_repos"].append(repo)
    if norm_api(url) and not access_params(url) and (kind == "cms" or not urlsplit(url).query):
        rec["endpoint"] = norm_api(url) if kind == "cms" else url
        if name:
            rec["name"] = safe_label(name)
    return rec


def safe_label(label):
    # Only compact human names; never copy addresses or trailing credential text as labels.
    val = re.sub(r"[\x00-\x1f\x7f]", "", str(label or "")).strip()
    return (val[:32] if not re.search(r"://|[&=?@]|[A-Za-z0-9_-]{30,}", val) else "") or "待审核"


def candidate_snapshot(pool):
    """Preserve all eligible historical rows, redact unpublishable URLs in public snapshots."""
    snapshot = dict(pool)
    snapshot["registry"] = {k: dict(v) for k, v in pool.get("registry", {}).items()}
    for kind, field in (("cms", "api"), ("live", "url")):
        def publishable(row):
            url = row.get(field)
            return (bool(norm_api(url)) and not access_params(url)
                    and (kind != "live" or not urlsplit(url).query))
        clean = []
        for row in pool.get(kind, []):
            if not publishable(row):
                continue
            entry = {field: norm_api(row[field]) if kind == "cms" else row[field]}
            if "name" in row:
                entry["name"] = safe_label(row["name"])
            if kind == "live" and "group" in row:
                entry["group"] = safe_label(row["group"])
            if kind == "cms" and "id" in row:
                ident = str(row["id"])
                if re.fullmatch(r"[a-zA-Z0-9._-]{1,48}", ident):
                    entry["id"] = ident
            if row.get("reviewed") is True:
                entry["reviewed"] = True
            clean.append(entry)
        snapshot[kind] = clean
    for rec in snapshot.get("registry", {}).values():
        url = rec.get("endpoint")
        if url and (not norm_api(url) or access_params(url) or urlsplit(url).query):
            rec.pop("endpoint", None)
            rec.pop("name", None)
    return snapshot


def clean_name(name):
    name = re.sub(r"\[[^\]]*\]", "", name)
    name = re.sub(r"\((?:\d+p|\d{3,4}x\d{3,4}|Not 24/7|Geo-blocked|HD|SD)\)", "", name, flags=re.I)
    return re.sub(r"\s{2,}", " ", name).strip(" -_·")


def harvest(body):
    """Return filtered rows and *metadata* children only. No regex extraction from arbitrary text."""
    if body.lstrip(b"\xef\xbb\xbf \t\n\r").startswith((b"#EXTM3U", b"#EXTINF")):
        items, title = [], None
        for line in decode(body).splitlines():
            line = line.strip()
            if line.startswith("#EXTINF"):
                title = clean_name(line.rpartition(",")[2])
                match = re.search(r'group-title="([^"]*)"', line)
                group = match.group(1) if match else "其他"
            elif title and line and not line.startswith("#"):
                if (CH_NAME.search(title) and not BLOCK.search(title + " " + group)
                        and norm_api(line) and not CRAWLER.search(line)):
                    items.append(("live", {"name": title[:24], "group": group or "其他", "url": line}))
                title = None
        return items, []
    doc = parse_json(body)
    if (not isinstance(doc, dict) or not any(k in doc for k in ("sites", "urls"))
            or not all(isinstance(doc.get(k, []), list) for k in ("sites", "urls"))):
        raise Reject("shape")
    items, children = [], []
    for site in doc.get("sites") or []:
        if not isinstance(site, dict) or str(site.get("type")) != "1":
            continue
        api, name = site.get("api"), str(site.get("name") or "")
        root = norm_api(api)
        if (not root or access_params(api) or site.get("jar") or CRAWLER.search(str(site))
                or BLOCK.search(name + " " + str(site.get("key", "")))
                or not re.search(r"/(?:api\.php/)?provide/vod/?$", urlsplit(api).path, re.I)):
            continue
        items.append(("cms", {"api": root, "id": "p" + key("cms", root)[4:16],
                              "name": safe_label(name)}))
    for row in doc.get("urls") or []:
        url = row.get("url") if isinstance(row, dict) else row
        if norm_api(url) and not CRAWLER.search(url):
            children.append(url)
    return items, children


def discover(pool, sources, live, upstreams, *, no_pre=False, transport=wire):
    known = {key("cms", s["api"]) for s in sources.get("sites", [])}
    known.update(key("live", ch["url"]) for ch in live.get("channels", []) if ch.get("url"))
    for kind, field in (("cms", "api"), ("live", "url")):
        for row in pool.setdefault(kind, []):
            register(pool, kind, row[field], "history", row.get("name"))
    saved = {key(k, row[f]) for k, f in (("cms", "api"), ("live", "url")) for row in pool[k]}
    allowed = {norm_api(url) for _, url in upstreams} - {None}
    visited = set()
    queue = deque((name, url, 0) for name, url in upstreams)
    stats = {}
    while queue and len(visited) < len(upstreams) + 32:
        name, url, depth = queue.popleft()
        if url in visited:
            continue
        visited.add(url)
        stat = stats.setdefault(name, Counter())
        stat["attempt"] += 1
        try:
            _, body = fetch(url, transport=transport, allowed=allowed)
            stat["download"] += 1
            items, children = harvest(body)
            stat["parsed"] += 1
        except Reject as exc:
            stat[str(exc)] += 1
            continue
        except (ValueError, TypeError, RecursionError):
            stat["shape"] += 1
            continue
        if depth < 2:
            for child in children[:32]:
                if norm_api(child) in allowed:
                    queue.append((name, child, depth + 1))
                else:
                    stat["external_skipped"] += 1
        for kind, item in items:
            stat[kind] += 1
            endpoint = item.get("api") or item["url"]
            token = key(kind, endpoint)
            if token in known:
                continue
            if token not in pool.get("registry", {}):
                stat["new_" + kind] += 1
            rec = register(pool, kind, endpoint, name, item.get("name"))
            if not rec.get("endpoint"):
                rec["status"] = "redacted"
                continue
            if token not in saved:
                item["name"] = safe_label(item.get("name"))
                if "group" in item:
                    item["group"] = safe_label(item["group"])
                pool[kind].append(item)
                saved.add(token)
    if not no_pre:
        for kind, field in (("cms", "api"), ("live", "url")):
            for row in pool[kind]:
                url = row[field]
                token = key(kind, url)
                if (row.get("reviewed") is not True or token in known or not norm_api(url)
                        or access_params(url) or (kind == "live" and urlsplit(url).query)
                        or BLOCK.search(str(row.get("name", "")) + " " + str(row.get("group", "")))):
                    continue
                rec = pool["registry"][token]
                try:
                    if kind == "cms":
                        root = origin(url)
                        _, data = fetch(root + "/api.php/provide/vod/?ac=detail&pg=1",
                                        allowed={root}, transport=transport)
                        obj = parse_json(data)
                        ok = isinstance(obj, dict) and isinstance(obj.get("list"), list)
                    else:
                        _, data = fetch(url, allowed=None, media=True, transport=transport)
                        ok = data.startswith(b"#EXTM3U")
                    rec["precheck"] = "ok" if ok else "shape"
                except Reject as exc:
                    rec["precheck"] = str(exc)
                except RecursionError:
                    rec["precheck"] = "shape"
    pool["generated"] = now()
    return stats


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="candidates.json")
    ap.add_argument("--sources", default="sources.json")
    ap.add_argument("--live", default="live.json")
    ap.add_argument("--url", action="append", default=[])
    ap.add_argument("--no-pre", action="store_true")
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args(argv)
    start = time.monotonic()
    pool = read(a.out, {})
    upstreams = UPSTREAMS + [("cli%d" % i, u) for i, u in enumerate(a.url)]
    stats = discover(pool, read(a.sources, {}), read(a.live, {}), upstreams, no_pre=a.no_pre)
    for name, stat in stats.items():
        print(name, dict(stat))
    counts = Counter(t.split(":")[0] for t in pool.get("registry", {}))
    print("registered", dict(counts), "queue", len(pool["cms"]), len(pool["live"]),
          "elapsed_s", round(time.monotonic() - start, 2), "dry", a.dry)
    if not a.dry:
        save(a.out, candidate_snapshot(pool))


if __name__ == "__main__":
    main()
