#!/usr/bin/env python3
"""Rotate through public publisher catalog metadata. No playback, approval, or publish path."""

import argparse
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

PAGE_SIZE, MAX_PAGE, MAX_BODY, MAX_SEEN = 5, 64, 384 * 1024, 4096
MAX_STATE, MAX_BUDGET = 896 * 1024, 2
STATE_FILE = "catalog-rotation-v1.json"
BLENDER = "https://studio.blender.org"
BLENDER_VIDEO = "https://video.blender.org"
BLENDER_CHANNEL = "blender_open_movies"
BLENDER_CHANNEL_API = BLENDER_VIDEO + "/api/v1/video-channels/" + BLENDER_CHANNEL + "/videos"
LOC = "https://www.loc.gov"
LOC_COLLECTION = LOC + "/collections/national-screening-room/"
NASA = "https://images.nasa.gov"
NASA_API = "https://images-api.nasa.gov/search"
SOURCES = {
    "blender-video": {"collection": BLENDER_VIDEO + "/c/" + BLENDER_CHANNEL + "/videos",
                      "catalog_documentation": "https://docs.joinpeertube.org/api-rest-reference/api/video-channels.html"},
    "blender": {"collection": BLENDER + "/films/"},
    "loc": {"collection": LOC_COLLECTION,
            "rights_policy": LOC_COLLECTION + "about-this-collection/rights-and-access/"},
    "nasa": {"collection": NASA + "/",
             "rights_policy": "https://www.nasa.gov/nasa-brand-center/images-and-media/"},
}
LANES = (
    ("blender-video", "official-open-movies", ""),
    ("blender", "studio-films", ""),  # HTML fallback only after eligible structured API failure.
    ("nasa", "earth-documentary", "earth documentary"),
    ("loc", "historical-animation", "animation"),
    ("nasa", "space-documentary", "space documentary"),
    ("loc", "historical-documentary", "documentary"),
    ("nasa", "earth-science", "earth science film"),
)
KEYS = {key for _, key, _ in LANES}
SLUG = r"[a-z0-9][a-z0-9-]{0,95}"
UUID4 = r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
LOC_ID = r"[a-z0-9][a-z0-9-_.]{0,99}"
NASA_ID = r"[A-Za-z0-9][A-Za-z0-9 _().&'+,-]{0,143}"
OMIT_NASA = re.compile(r"\b(?:trailer|teaser|promo|excerpt|b[\s-]?roll)\b", re.I)


OMIT_BLENDER = re.compile(
    r"\b(?:teaser|trailer|preview|showreel|production log|behind the scenes|making of)\b", re.I)
FALLBACK_ERRORS = frozenset({"server_error", "network_error", "invalid_catalog_shape"})


class SourceError(ValueError):
    def __init__(self, reason, delay=0):
        super().__init__(reason)
        self.reason, self.delay = reason, delay


def reject_duplicates(pairs):
    result = {}
    for k, v in pairs:
        if k in result:
            raise ValueError("duplicate field")
        result[k] = v
    return result


def json_object(body):
    def reject_constant(_):
        raise ValueError("invalid numeric constant")
    result = json.loads(body, object_pairs_hook=reject_duplicates, parse_constant=reject_constant)
    if not isinstance(result, dict):
        raise ValueError("expected object")
    return result


def title_text(value):
    return (" ".join(value.split()) if isinstance(value, str) and value.isprintable() else "")[:200]


def candidate(provider, ident, title, page):
    return {"id": f"{provider}:{ident}", "provider": provider, "title": title, "item_page": page,
            "rights_evidence_url": page, **SOURCES[provider],
            "scope": "public_metadata_qa", "rights_status": "item_review_required",
            "content_status": "edition_completeness_language_audience_unverified",
            "reviewed": False, "probe_allowed": False, "publish_allowed": False}


class BlenderCards(HTMLParser):
    def __init__(self):
        super().__init__()
        self.items = {}

    def handle_starttag(self, tag, attrs):
        a = {key: value or "" for key, value in attrs}
        match = re.fullmatch(r"/projects/(" + SLUG + r")/", a.get("href", ""))
        title = title_text(a.get("aria-label", ""))
        if tag == "a" and "cards-item-content" in a.get("class", "").split() and match and title:
            item = match.group(1)
            self.items.setdefault(item, candidate("blender", item, title, BLENDER + match[0]))


def nonnegative(value):
    if type(value) is not int or value < 0:
        raise ValueError("invalid result count")
    return value


def parse_catalog(provider, body, page):
    if provider == "blender":
        parser = BlenderCards()
        parser.feed(body)
        parser.close()
        items = list(parser.items.values())
        if not items or len(items) > MAX_PAGE * PAGE_SIZE:
            raise ValueError("unexpected film card count")
        start = (page - 1) * PAGE_SIZE
        return items[start:start + PAGE_SIZE], len(items), min(PAGE_SIZE, max(0, len(items) - start))
    data = json_object(body)
    if provider == "blender-video":
        raw, total = data["data"], nonnegative(data["total"])
    elif provider == "loc":
        raw = data["results"]
        total = nonnegative(data["pagination"]["total"])
    else:
        collection = data["collection"]
        raw, total = collection["items"], nonnegative(collection["metadata"]["total_hits"])
    start = (page - 1) * PAGE_SIZE
    if not isinstance(raw, list) or len(raw) != min(PAGE_SIZE, max(0, total - start)):
        raise ValueError("inconsistent result page")
    result = []
    for row in raw:
        if not isinstance(row, dict):
            raise ValueError("invalid metadata item")
        if provider == "blender-video":
            account, channel, privacy = row["account"], row["channel"], row["privacy"]
            if not all(isinstance(d, dict) for d in (account, channel, privacy)):
                raise ValueError("missing publisher identity")
            ident, title = row.get("uuid"), title_text(row.get("name"))
            if (row.get("isLocal") is not True or type(privacy.get("id")) is not int or privacy["id"] != 1
                    or account.get("host") != "video.blender.org" or account.get("name") != "blender"
                    or channel.get("host") != "video.blender.org" or channel.get("name") != BLENDER_CHANNEL
                    or not isinstance(ident, str) or not re.fullmatch(UUID4, ident)
                    or row.get("url") != BLENDER_VIDEO + "/videos/watch/" + ident
                    or not title or OMIT_BLENDER.search(title)):
                continue
            duration = nonnegative(row["duration"])
            if duration == 0 or row.get("isLive") is True:
                continue
            page = BLENDER_VIDEO + "/videos/watch/" + ident
            # Duration is publisher metadata, not permission or completeness.
            # A watch page does not declare a reusable movie license.
            item = candidate(provider, ident, title, page)
            item["publisher_declared_duration_seconds"] = duration
            item["catalog_evidence_only"] = True
            result.append(item)
        elif provider == "loc":
            # Search API supplies canonical item URL; never follow any response links.
            url = row.get("id")
            match = re.fullmatch(re.escape(LOC) + r"/item/(" + LOC_ID + r")/?", url if isinstance(url, str) else "")
            title = title_text(row.get("title"))
            if match and title and any(x in ("film, video", "film and videos")
                                      for x in (row.get("original_format") or [])):
                result.append(candidate(provider, match[1], title, LOC + "/item/" + match[1] + "/"))
        else:
            records = row.get("data")
            if not isinstance(records, list) or len(records) != 1 or not isinstance(records[0], dict):
                raise ValueError("invalid media metadata")
            item = records[0]
            title, ident = title_text(item.get("title")), item.get("nasa_id")
            if (item.get("media_type") == "video" and title and not OMIT_NASA.search(title)
                    and isinstance(ident, str) and re.fullmatch(NASA_ID, ident)
                    and not OMIT_NASA.search(ident)):
                result.append(candidate(provider, ident, title, NASA + "/details/" + quote(ident, safe="")))
    return result, total, len(raw)


def request_for(provider, query, page):
    if provider == "blender":
        return BLENDER + "/films/", "text/html"
    if provider == "blender-video":
        return BLENDER_CHANNEL_API + "?" + urlencode(
            {"sort": "-publishedAt", "count": PAGE_SIZE, "start": (page - 1) * PAGE_SIZE}), "application/json"
    if provider == "loc":
        return LOC_COLLECTION + "?" + urlencode(
            dict(fo="json", at="results,pagination", q=query, sp=page, c=PAGE_SIZE)), "application/json"
    return NASA_API + "?" + urlencode(
        dict(q=query, media_type="video", page=page, page_size=PAGE_SIZE)), "application/json"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def retry_after(value, now):
    if not value:
        return 0
    if re.fullmatch(r"[0-9]{1,12}", value):
        return int(value)
    try:
        parsed = parsedate_to_datetime(value)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return max(0, int(parsed.timestamp()) - now)
    except (ValueError, TypeError, OverflowError):
        return 0


def fetch_catalog(url, mime, now):
    # Callers use only hard-coded publisher endpoints. No proxies, cookies, auth,
    # redirects, dynamic result endpoints, media, or credentialed fallbacks.
    opener = build_opener(ProxyHandler({}), NoRedirect())
    req = Request(url, headers={"User-Agent": "LiteFlix-CatalogDiscovery/1.0 (public metadata only)",
                                "Accept": mime, "Accept-Encoding": "identity"})
    try:
        deadline = time.monotonic() + 10
        with opener.open(req, timeout=8) as response:
            if response.status != 200 or response.headers.get_content_type() not in (
                    {mime} if mime == "text/html" else {"application/json", "application/vnd.collection+json"}):
                raise SourceError("unexpected_response")
            data = bytearray()
            while len(data) <= MAX_BODY and time.monotonic() < deadline:
                chunk = response.read1(min(16384, MAX_BODY + 1 - len(data)))
                if not chunk:
                    return data.decode("utf-8")
                data.extend(chunk)
            raise SourceError("response_limit")
    except HTTPError as exc:
        status = int(exc.code)
        delay = retry_after(exc.headers.get("Retry-After"), now)
        exc.close()
        if status in (401, 403, 451):
            raise SourceError("access_denied", max(delay, 86400)) from None
        if status == 429:
            raise SourceError("rate_limited", max(delay, 21600)) from None
        if 300 <= status < 400:
            raise SourceError("redirect_refused", max(delay, 86400)) from None
        raise SourceError("server_error" if status >= 500 else "client_error", delay) from None
    except (URLError, OSError):
        raise SourceError("network_error") from None
    except UnicodeError:
        raise SourceError("unexpected_encoding") from None


def state_new():
    return {"version": 1, "next_lane": 0, "pages": {}, "providers": {}, "seen": []}


def id_valid(value):
    if not isinstance(value, str) or ":" not in value:
        return False
    provider, ident = value.split(":", 1)
    pattern = {"blender-video": UUID4, "blender": SLUG, "nasa": NASA_ID, "loc": LOC_ID}.get(provider)
    return bool(pattern and re.fullmatch(pattern, ident))


def read_state(path):
    try:
        with path.open("rb") as file:
            raw = file.read(MAX_STATE + 1)
    except FileNotFoundError:
        return state_new()
    if len(raw) > MAX_STATE:
        raise ValueError("checkpoint size limit")
    state = json_object(raw)
    state_pages, providers, seen = state["pages"], state["providers"], state["seen"]
    if (state.keys() != state_new().keys() or type(state["version"]) is not int or state["version"] != 1
            or nonnegative(state["next_lane"]) >= len(LANES) or not isinstance(state_pages, dict)
            or set(state_pages) - KEYS or any(not 1 <= nonnegative(n) <= MAX_PAGE for n in state_pages.values())
            or not isinstance(providers, dict) or set(providers) - SOURCES.keys()
            or not isinstance(seen, list) or len(seen) > MAX_SEEN or not all(map(id_valid, seen))
            or len(seen) != len(set(seen))):
        raise ValueError("invalid checkpoint")
    for value in providers.values():
        if (not isinstance(value, dict) or set(value) - {"not_before", "failures", "fallback_allowed"}
                or type(value.get("fallback_allowed", False)) is not bool
                or nonnegative(value["failures"]) > 8 or nonnegative(value["not_before"]) > 2**53):
            raise ValueError("invalid backoff checkpoint")
    return state


def rotation(state, budget, now, fetch):
    if not 1 <= budget <= MAX_BUDGET:
        raise ValueError("invalid request budget")
    attempts, entries, used = [], [], set()
    recent = dict.fromkeys(state["seen"])
    cursor = state["next_lane"]
    # Always rotate the starting lane; provider deduplication/backoff cannot starve a topic.
    state["next_lane"] = (cursor + 1) % len(LANES)
    n_skipped = 0
    for offset in range(len(LANES)):
        if len(attempts) >= budget:
            break
        index = (cursor + offset) % len(LANES)
        provider, lane, query = LANES[index]
        backoff = state["providers"].get(provider, {"not_before": 0, "failures": 0})
        if provider == "blender":
            primary = state["providers"].get("blender-video", {})
            # The fallback is another publisher metadata index, never an
            # access-control bypass. Do not start with HTML when the API retry is due.
            if (not primary.get("fallback_allowed", False)
                    or now >= primary["not_before"]):
                continue
        if provider in used:
            continue
        if now < backoff["not_before"]:
            n_skipped += 1
            used.add(provider)
            continue
        used.add(provider)
        page = state["pages"].get(lane, 1)
        run = {"provider": provider, "lane": lane, "query": query, "page": page}
        attempts.append(run)
        reason = ""
        try:
            rows, total, observed = parse_catalog(provider, fetch(*request_for(provider, query, page), now), page)
        except SourceError as exc:
            reason, delay = exc.reason, exc.delay
        except (ValueError, TypeError, KeyError, RecursionError):
            reason, delay = "invalid_catalog_shape", 21600
        if reason:
            prior_failures = backoff["failures"]
            until = now + max(900 * 2**prior_failures, delay, backoff["not_before"] - now)
            state["providers"][provider] = {"not_before": until, "failures": min(8, prior_failures + 1)}
            if provider == "blender-video":
                state["providers"][provider]["fallback_allowed"] = reason in FALLBACK_ERRORS
            run.update(result=reason, retry_after_utc=timestamp(until))
            continue
        state["providers"].pop(provider, None)
        state["pages"][lane] = page + 1 if page < MAX_PAGE and total > page * PAGE_SIZE else 1
        dupe, added = 0, 0
        for row in rows:
            ident = row["id"]
            if ident in recent:
                dupe += 1
                recent.pop(ident)
                recent[ident] = None
                continue
            recent[ident] = None
            added += 1
            entries.append({**row, "discovered_at_utc": timestamp(now), "lane": lane, "page": page})
        run.update(result="metadata_ok", total_reported=total, total_kind="publisher_catalog_records",
                   observed=observed, excluded_metadata=observed - len(rows), duplicate=dupe, new=added)
    state["seen"] = list(recent)[-MAX_SEEN:]
    return {"report_kind": "catalog_discovery_review_only", "observed_at_utc": timestamp(now),
            "request_budget": budget, "requests": len(attempts), "providers_cooling_down": n_skipped,
            "metadata_pages_read": sum(x["result"] == "metadata_ok" for x in attempts),
            "new_for_review": len(entries), "duplicates": sum(x.get("duplicate", 0) for x in attempts),
            "probe_requests": 0, "published": 0, "runs": attempts, "candidates": entries}


def timestamp(value):
    return datetime.fromtimestamp(min(value, 253402300799), timezone.utc).isoformat()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--online", action="store_true", required=True, help="Explicitly allow public metadata requests.")
    parser.add_argument("--state-dir", type=Path, required=True, help="Dedicated existing local directory outside the repo.")
    parser.add_argument("--budget", type=int, default=MAX_BUDGET, choices=range(1, MAX_BUDGET + 1))
    args = parser.parse_args(argv)
    lock = None
    try:
        directory = args.state_dir.resolve(strict=True)
        if (not directory.is_dir() or str(directory).startswith(("\\\\", "//"))
                or any((where / ".git").exists() for where in [directory, *directory.parents])):
            raise ValueError("checkpoint must be outside Git worktrees and network shares")
        path = directory / STATE_FILE
        if path.is_symlink() or (path.exists() and not path.is_file()):
            raise ValueError("checkpoint must be a regular local file")
        (directory / (STATE_FILE + ".lock")).mkdir()
        lock = directory / (STATE_FILE + ".lock")
        state = read_state(path)
        report = rotation(state, args.budget, int(time.time()), fetch_catalog)
        temporary = lock / "next.json"
        with temporary.open("x", encoding="utf-8") as handle:
            json.dump(state, handle, ensure_ascii=True)
        temporary.replace(path)
        print(json.dumps(report, ensure_ascii=True, indent=2))
        if not report["metadata_pages_read"]:
            return 3
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        print("Discovery stopped: checkpoint unreadable, locked, unsafe, or unwritable.", file=sys.stderr)
        return 2
    finally:
        if lock is not None:
            (lock / "next.json").unlink(missing_ok=True)
            lock.rmdir()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
