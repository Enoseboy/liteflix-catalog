#!/usr/bin/env python3
"""Join private candidate intake with redacted evidence. No network, writes or promotion."""

import argparse
from datetime import date
import json
import re
import sys

from source_registry import USES, date_value, local_registry, review
from source_verification_shadow import assess, passed

MAX_RIGHTS_AGE_DAYS = 30
MAX_DEVICE_AGE_DAYS = 7
SLUG = re.compile(r"[a-z][a-z0-9-]{0,38}\Z")
MEDIA_ALIAS = re.compile(r"[a-z][a-z0-9-]{0,38}\.(m3u8|ts|m4s|mp4)\Z")
MANIFEST_CHARS = re.compile(r'[# ,.:=_"\r\n0-9a-zA-Z-]+\Z')
ROLES = ("operator", "origin", "cdn")
BUNDLE = {"schema_version", "qualification"}
ROW = {"candidate_id", "rights_review", "dependencies", "evidence"}
RIGHTS_REVIEW = {"evidence_ref", "use", "territory", "reviewed_on", "sample_item_id"}
OBS = {"sample_item_id", "platform", "observation", "frames_presented", "media_seconds_advanced",
       "observed_height", "startup_ms", "rebuffer_ms", "recovery_ms", "network", "cache",
       "seek_ok", "resume_ok", "tested_on"}


def shape(value, required=(), optional=()):
    if not isinstance(value, dict) or not set(required) <= value.keys() <= set(required) | set(optional):
        raise ValueError("invalid evidence shape")
    return value


def slug(s):
    return isinstance(s, str) and SLUG.fullmatch(s) is not None


def media_alias(s):
    return isinstance(s, str) and MEDIA_ALIAS.fullmatch(s) is not None


def verify_manifest_evidence(d, variant=False):
    required = ("uri",) if variant else ()
    shape(d, required, ("http_status", "timeout", "text"))
    if variant and not media_alias(d["uri"]):
        raise ValueError("use a redacted variant alias")
    if "text" not in d:
        return
    content = d["text"]
    if (not isinstance(content, str) or len(content) > 4096 or
            (content and not MANIFEST_CHARS.fullmatch(content)) or
            any(not media_alias(line.strip()) for line in content.splitlines()
                if line.strip() and not line.lstrip().startswith("#"))):
        raise ValueError("use redacted playlist snippets, not upstream URLs")


def validate_evidence(evidence, candidate):
    shape(evidence, ("candidate_id", "evidence_kind"), ("catalog", "delivery", "client"))
    if evidence["candidate_id"] != candidate:
        raise ValueError("candidate mismatch")
    cat = evidence.get("catalog")
    if cat is not None:
        shape(cat, (), ("http_status", "pages", "sample_item_id", "detail_item_id", "playback_entry_present"))
        if any(not slug(cat[k]) for k in ("sample_item_id", "detail_item_id") if k in cat):
            raise ValueError("use redacted item aliases")
        pages = cat.get("pages", [])
        if not isinstance(pages, list) or any(not isinstance(p, list) or any(not slug(x) for x in p) for p in pages):
            raise ValueError("use redacted listing aliases")
    delivery = evidence.get("delivery")
    if delivery is not None:
        shape(delivery, ("sample_item_id",), ("manifest", "variant", "segments"))
        if not slug(delivery["sample_item_id"]):
            raise ValueError("use a redacted delivery item alias")
        if "manifest" in delivery:
            verify_manifest_evidence(delivery["manifest"])
        if "variant" in delivery:
            verify_manifest_evidence(delivery["variant"], variant=True)
        segs = delivery.get("segments", [])
        if not isinstance(segs, list) or len(segs) > 2:
            raise ValueError("send at most two segment samples")
        for seg in segs:
            shape(seg, ("uri",), ("http_status", "timeout", "prefix_hex"))
            if not media_alias(seg["uri"]):
                raise ValueError("use a redacted segment alias")
    client = evidence.get("client")
    if client is not None:
        shape(client, ("sample_item_id",), OBS - {"sample_item_id"})
        if not slug(client["sample_item_id"]):
            raise ValueError("use a redacted playback item alias")


def gate_rights(row, registry_rights, use, territory, as_of):
    audit = row.get("rights_review")
    if audit is None:
        return "rights_review_missing"
    shape(audit, RIGHTS_REVIEW)
    if (audit["evidence_ref"] != registry_rights["evidence_ref"] or audit["use"] != use or
            audit["territory"] != territory):
        return "rights_review_scope_mismatch"
    checked = date_value(audit["reviewed_on"])
    if not 0 <= (as_of - checked).days <= MAX_RIGHTS_AGE_DAYS:
        return "rights_review_stale_or_future"
    title = (row["evidence"].get("catalog") or {}).get("sample_item_id")
    if not slug(audit["sample_item_id"]) or audit["sample_item_id"] != title:
        return "rights_review_sample_mismatch"
    return None


def device_current(row, as_of):
    tested = (row["evidence"].get("client") or {}).get("tested_on")
    if tested is None:
        return False
    tested = date_value(tested)
    reviewed = date_value(row["rights_review"]["reviewed_on"])
    return reviewed <= tested <= as_of and (as_of - tested).days <= MAX_DEVICE_AGE_DAYS


def dependency_group(rows):
    """Group overlapping declared failure domains, including transitive overlaps."""
    lookup = {}
    parent = {key: key for key in rows}

    def find(k):
        while k != parent[k]:
            k = parent[k]
        return k

    for key, labels in rows.items():
        for role, label in labels.items():
            old = lookup.setdefault((role, label), key)
            parent[find(key)] = find(old)
    return {key: [other for other in rows if other != key and find(key) == find(other)]
            for key in rows}


def qualify(registry, bundle, *, use, territory, as_of):
    intake = review(registry, use=use, territory=territory, as_of=as_of)
    status_rows = intake["review"]
    raw_by_id = {item["id"]: item for item in registry["sources"]}
    shape(bundle, BUNDLE)
    raw_rows = bundle["qualification"]
    if type(bundle["schema_version"]) is not int or bundle["schema_version"] != 1 or not isinstance(raw_rows, list):
        raise ValueError("invalid evidence schema")
    if len(raw_rows) > len(raw_by_id):
        raise ValueError("too many evidence rows")
    by_id, labels = {}, {}
    for row in raw_rows:
        shape(row, ("candidate_id", "evidence"), ROW - {"candidate_id", "evidence"})
        key = row["candidate_id"]
        if not slug(key) or key not in raw_by_id or key in by_id:
            raise ValueError("unknown or repeated candidate")
        by_id[key] = row
        validate_evidence(row["evidence"], key)
        deps = row.get("dependencies")
        if deps is not None:
            shape(deps, ROLES)
            if any(not slug(label) or label == "unknown" for label in deps.values()):
                raise ValueError("use source aliases, not known-unknown labels")
            labels[key] = deps

    reviewed = {}
    public = []
    for candidate in status_rows:
        key = candidate["id"]
        if not slug(key):
            raise ValueError("candidate ID must be a compatible short opaque alias")
        row = by_id.get(key)
        result = {"candidate_id": key}
        reasons = list(candidate["reasons"])
        if reasons:
            result.update(state="excluded", reason_codes=reasons)
        elif row is None:
            result.update(state="pending_review", reason_codes=["no_evidence"])
        else:
            rights_issue = gate_rights(row, raw_by_id[key]["rights"], use, territory, as_of)
            if rights_issue:
                result.update(state="pending_review", reason_codes=[rights_issue])
            else:
                scores = assess(row["evidence"])
                stages = {name: scores[name] for name in ("catalog", "delivery", "client")}
                result["stages"] = stages
                if key in labels:
                    reviewed[key] = labels[key]
                if scores["evidence_kind"] == "synthetic":
                    reasons = ["synthetic_not_device_evidence"]
                elif not all(passed(stage) for stage in stages.values()):
                    reasons = ["playback_evidence_incomplete"]
                elif not device_current(row, as_of):
                    reasons = ["device_evidence_missing_or_stale"]
                elif key not in labels:
                    reasons = ["dependency_evidence_missing"]
                result.update(state="pending_review" if reasons else "ready_for_manual_review", reason_codes=reasons)
        public.append(result)
    groups = dependency_group(reviewed)
    for result in public:
        key = result["candidate_id"]
        if key in groups:
            other = groups[key]
            result["independence"] = {"state": "shared_declared_dependency" if other else "not_proven",
                                      "same_failure_group": other}
    return {"mode": "qualification_report_only", "automatic_promotion": False, "candidates": public}


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    p.add_argument("--registry", required=True)
    p.add_argument("--evidence", required=True)
    p.add_argument("--use", required=True, choices=USES)
    p.add_argument("--territory", required=True)
    p.add_argument("--as-of", help="YYYY-MM-DD; default local date; never use historical tests to approve release")
    a = p.parse_args(argv)
    try:
        result = qualify(local_registry(a.registry), local_registry(a.evidence), use=a.use,
                         territory=a.territory, as_of=date_value(a.as_of) if a.as_of else date.today())
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError):
        print("qualification rejected: invalid private input", file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=True, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
