#!/usr/bin/env python3
"""Offline, opt-in playback evidence grader. Never fetches URLs or writes files."""

from argparse import ArgumentParser
import json
import math
from pathlib import Path
import re
import sys

MAX_INPUT = 512 * 1024
MAX_MANIFEST = 64 * 1024
SAFE_ID = re.compile(r"[a-z][a-z0-9_-]{0,39}\Z")
CATEGORIES = {"fail", "pass", "pending"}


def grade(status, reason):
    assert status in CATEGORIES
    return {"status": status, "reason": reason}


def passed(stage):
    return stage["status"] == "pass"


def measure(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0


def status_of(record):
    return record.get("http_status") if isinstance(record, dict) else None


def grade_catalog(ev):
    if not isinstance(ev, dict):
        return grade("pending", "no_catalog_evidence")
    if status_of(ev) != 200:
        return grade("fail", "catalog_http")
    pages = ev.get("pages")
    if not isinstance(pages, list) or len(pages) < 2:
        return grade("fail", "catalog_pagination_unproven")
    if any(not isinstance(p, list) or not p or
           any(not isinstance(i, str) or not i.strip() for i in p) for p in pages[:2]):
        return grade("fail", "catalog_shape")
    if len(set(pages[0] + pages[1])) != len(pages[0]) + len(pages[1]):
        return grade("fail", "catalog_pagination_repeats_items")
    title = ev.get("sample_item_id")
    if not isinstance(title, str) or title not in pages[0] + pages[1]:
        return grade("fail", "catalog_sample_not_listed")
    if ev.get("detail_item_id") != title or ev.get("playback_entry_present") is not True:
        return grade("fail", "catalog_detail_missing_entry")
    return grade("pass", "catalog_two_pages_and_detail")


def parse_manifest(ev):
    if not isinstance(ev, dict):
        return grade("pending", "no_manifest_evidence"), "", []
    if ev.get("timeout") is True:
        return grade("fail", "manifest_timeout"), "", []
    if status_of(ev) != 200:
        return grade("fail", "manifest_http"), "", []
    body = ev.get("text")
    if not isinstance(body, str) or len(body) > MAX_MANIFEST:
        return grade("fail", "manifest_missing_or_truncated"), "", []
    lines = [line.strip() for line in body.lstrip("\ufeff").splitlines() if line.strip()]
    if not lines or lines[0] != "#EXTM3U" or any(line.startswith("<") for line in lines):
        return grade("fail", "manifest_not_hls"), "", []
    for line in lines:
        # No encrypted/fairplay streams, keys, external renditions or byte-range workarounds.
        if line.startswith("#EXT-X-SESSION-KEY:") or (
            line.startswith("#EXT-X-KEY:") and not re.match(r"#EXT-X-KEY:METHOD=NONE(?:,|$)", line)
        ):
            return grade("pending", "unsupported_encryption"), "", []
    variants = [
        (lines[i + 1], tag)
        for i, tag in enumerate(lines[:-1])
        if tag.startswith("#EXT-X-STREAM-INF:") and not lines[i + 1].startswith("#")
    ]
    if variants:
        return grade("pass", "parsed_master"), "master", variants
    if any(l.startswith("#EXT-X-STREAM-INF:") for l in lines):
        return grade("fail", "master_without_variant"), "", []
    media = []
    duration = None
    for line in lines[1:]:
        if line.startswith("#EXTINF:"):
            try:
                duration = float(line[8:].split(",", 1)[0])
            except ValueError:
                duration = None
        elif not line.startswith("#"):
            if measure(duration) and duration > 0:
                media.append((line, duration))
            duration = None
    if not media:
        return grade("fail", "playlist_without_segments"), "", []
    return grade("pass", "parsed_media"), "media", media


def check_segment(segment):
    if segment.get("timeout") is True:
        return grade("fail", "segment_timeout")
    if status_of(segment) not in (200, 206):
        return grade("fail", "segment_http")
    try:
        hex_prefix = segment.get("prefix_hex")
        if not isinstance(hex_prefix, str) or len(hex_prefix) > 8192:
            return grade("fail", "segment_sample_missing_or_oversize")
        data = bytes.fromhex(hex_prefix)
    except ValueError:
        return grade("fail", "segment_invalid_prefix")
    # Small structural checks only: TS packet alignment or a valid first ISO-BMFF box.
    # These checks are deliberately not a decoder and do not imply full segment receipt.
    if len(data) >= 377 and (data[0], data[188], data[376]) == (71, 71, 71):
        return grade("pass", "ts_sync_prefix")
    if len(data) >= 8 and data[4:8] in (b"styp", b"sidx", b"moof", b"ftyp"):
        if int.from_bytes(data[:4], "big") >= 8:
            return grade("pass", "fmp4_box_prefix")
    return grade("fail", "segment_not_media_prefix")


def grade_delivery(ev):
    """Check HLS shape and two distinct associated segment prefixes."""
    if not isinstance(ev, dict):
        return grade("pending", "no_delivery_evidence")
    outcome, kind, links = parse_manifest(ev.get("manifest"))
    if not passed(outcome):
        return outcome
    if kind == "master":
        variant = ev.get("variant")
        if not isinstance(variant, dict):
            return grade("pending", "no_variant_evidence")
        if not isinstance(variant.get("uri"), str) or variant["uri"] not in {uri for uri, _ in links}:
            return grade("fail", "variant_not_listed")
        outcome, kind, links = parse_manifest(variant)
        if not passed(outcome):
            return outcome
        if kind != "media":
            return grade("fail", "variant_not_media_playlist")
    samples = ev.get("segments")
    if not isinstance(samples, list) or len(samples) != 2:
        return grade("pending", "two_segment_samples_required")
    listed = {uri for uri, _ in links}
    seen = set()
    for segment in samples:
        if not isinstance(segment, dict) or not isinstance(segment.get("uri"), str):
            return grade("fail", "invalid_segment_evidence")
        uri = segment["uri"]
        if uri not in listed or uri in seen:
            return grade("fail", "segment_unlisted_or_duplicate")
        seen.add(uri)
        outcome = check_segment(segment)
        if not passed(outcome):
            return outcome
    return grade("pass", "two_hls_segment_prefixes_only")


def grade_client(ev):
    if not isinstance(ev, dict):
        return grade("pending", "no_android_playback_observation")
    # Self-reported on-device evidence is deliberately separate from endpoint shape.
    if ev.get("platform") != "android" or ev.get("observation") != "device_manual":
        return grade("pending", "not_android_device_observation")
    required = ("frames_presented", "media_seconds_advanced", "observed_height", "startup_ms", "rebuffer_ms", "recovery_ms")
    if any(not measure(ev.get(key)) for key in required):
        return grade("pending", "incomplete_playback_observation")
    if ev.get("network") != "target_wifi":
        return grade("pending", "target_network_not_observed")
    if ev.get("seek_ok") is False or ev.get("resume_ok") is False:
        return grade("fail", "seek_or_resume_not_passed")
    if ev.get("seek_ok") is not True or ev.get("resume_ok") is not True:
        return grade("pending", "incomplete_playback_observation")
    if (ev["frames_presented"] < 2 or ev["observed_height"] < 1080 or
            ev["media_seconds_advanced"] < 900):
        return grade("fail", "insufficient_video_progress_or_quality")
    startup_bound = {"cold": 5000, "warm": 3000}.get(ev.get("cache") if isinstance(ev.get("cache"), str) else None)
    if startup_bound is None:
        return grade("pending", "cache_state_missing")
    if ev["startup_ms"] > startup_bound or ev["rebuffer_ms"] > 9000 or ev["recovery_ms"] > 5000:
        return grade("fail", "playback_slo_not_met")
    return grade("pass", "single_reported_android_sample_not_catalog_guarantee")


def assess(ev):
    if not isinstance(ev, dict) or not isinstance(ev.get("candidate_id"), str) or not SAFE_ID.fullmatch(ev["candidate_id"]):
        raise ValueError("candidate_id must be a non-secret short lowercase slug")
    kind = ev.get("evidence_kind")
    if kind not in ("synthetic", "authorized_local"):
        raise ValueError("evidence_kind must be synthetic or authorized_local")
    cat = grade_catalog(ev.get("catalog"))
    delivery = grade_delivery(ev.get("delivery"))
    client = grade_client(ev.get("client")) if kind == "authorized_local" else grade("pending", "synthetic_cannot_verify_client")
    catalog = ev.get("catalog")
    title = catalog.get("sample_item_id") if isinstance(catalog, dict) else None
    for ev_key, result in (("delivery", delivery), ("client", client)):
        if not passed(result):
            continue
        sample = ev[ev_key].get("sample_item_id")
        if not all(isinstance(value, str) and value.strip() for value in (title, sample)):
            result.update(grade("pending", "sample_item_id_missing"))
        elif sample != title:
            result.update(grade("fail", "sample_item_mismatch"))
    return {"mode": "shadow_report_only", "candidate_id": ev["candidate_id"], "evidence_kind": kind,
            "catalog": cat, "delivery": delivery, "client": client}


def main(argv=None):
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("evidence", help="authorized local JSON evidence, or '-' for stdin")
    args = parser.parse_args(argv)
    try:
        if args.evidence == "-":
            raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        else:
            with Path(args.evidence).open("rb") as stream:
                raw = stream.read(MAX_INPUT + 1)
        if len(raw) > MAX_INPUT:
            raise ValueError("evidence too large")
        aggregate = assess(json.loads(raw))
    except (OSError, ValueError, UnicodeError, OverflowError):
        # Never print filenames, exception fragments, URLs, trace dumps or tokens.
        print("invalid local evidence", file=sys.stderr)
        return 2
    print(json.dumps(aggregate, ensure_ascii=True, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
