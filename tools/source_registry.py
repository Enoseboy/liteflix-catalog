#!/usr/bin/env python3
"""Classify opt-in candidate catalogs from a private local registry. No I/O beyond local input and stdout."""

import argparse
import datetime as dt
import ipaddress
import json
import ntpath
import os
from pathlib import Path, PureWindowsPath
import re
import stat
import sys
from urllib.parse import urlsplit

LIMIT = 65536
WINDOWS = os.name == "nt"
MAX_ENTRIES = 128
REGISTRY_KEYS = {"schema_version", "sources"}
ENTRY_KEYS = {"id", "enabled", "kind", "catalog_url", "execution_zone", "rights"}
RIGHTS_KEYS = {"basis", "evidence_ref", "uses", "territories", "valid_through"}
TIERS = {
    "jellyfin": (1, {"owner_or_license"}),
    "emby": (1, {"owner_or_license"}),
    "official_partner_catalog": (2, {"partner_license"}),
    "open_catalog": (3, {"public_domain", "open_license"}),
}
USES = ("household", "qa")
ZONES = ("owner_network", "approved_external")
SLUG = re.compile(r"[a-z][a-z0-9-]{0,47}")
EVIDENCE_REF = re.compile(r"ref:[a-z][a-z0-9-]{0,63}")
REGION = re.compile(r"[A-Z]{2}")
DATE = re.compile(r"\d{4}-\d{2}-\d{2}", re.ASCII)
HOST_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
PATH = re.compile(r"/[A-Za-z0-9._~/-]*")
MEDIA_SUFFIXES = {".m3u", ".m3u8", ".mpd", ".mp4", ".mkv", ".ts", ".webm", ".mov", ".ism", ".mp3", ".aac",
                  ".avi", ".flv", ".m4v", ".wmv", ".mpeg", ".mpg", ".3gp", ".m4s", ".m2ts",
                  ".ogg", ".ogv", ".m4a", ".wav", ".flac", ".opus"}


class InvalidRegistry(ValueError):
    pass


def strict_object(pairs):
    result = {}
    for k, v in pairs:
        if k in result:
            raise InvalidRegistry("duplicate JSON field")
        result[k] = v
    return result


def reject_constant(_):
    raise InvalidRegistry("non-standard JSON constant")


def date_value(text):
    if not isinstance(text, str) or not DATE.fullmatch(text):
        raise InvalidRegistry("date must use YYYY-MM-DD")
    try:
        return dt.date.fromisoformat(text)
    except ValueError:
        raise InvalidRegistry("invalid calendar date") from None


def windows_drive_type(root):
    import ctypes

    # Query the DOS device namespace first, without opening a disconnected
    # mapping. Fail closed for redirectors and indirect aliases such as SUBST.
    api = ctypes.windll.kernel32
    target = ctypes.create_unicode_buffer(32768)
    if not api.QueryDosDeviceW(root[:2], target, len(target)):
        return 0
    if not re.fullmatch(r"\\Device\\(?:HarddiskVolume|CdRom|Floppy)\d+", target.value, re.I):
        return 0
    return api.GetDriveTypeW(root)


def windows_attributes(path):
    import ctypes

    # GetFileAttributesW returns attributes of the final link itself.
    attrs = ctypes.windll.kernel32.GetFileAttributesW(str(path))
    if attrs == -1:
        raise OSError("file attributes unavailable")
    return attrs


def windows_local_path(name):
    # Resolve relative names lexically. Drive-relative names (Z:file) would
    # require consulting a separate working directory for that drive.
    path = PureWindowsPath(name)
    if path.drive and not path.root:
        raise InvalidRegistry("use an absolute or local relative registry path")
    if not path.is_absolute():
        path = PureWindowsPath(os.getcwd()) / path
    path = PureWindowsPath(ntpath.normpath(str(path)))
    if (not re.fullmatch(r"[a-zA-Z]:", path.drive) or not path.root
            or windows_drive_type(path.anchor) not in (2, 3, 5, 6)):
        raise InvalidRegistry("use a known local drive")
    # Check each parent before asking Windows for the next component.
    current = PureWindowsPath(path.anchor)
    for part in path.parts[1:]:
        if part.endswith((" ", ".")) or ":" in part:
            raise InvalidRegistry("use a regular local path")
        current /= part
        if windows_attributes(current) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise InvalidRegistry("use a local registry without links or reparse points")
    return Path(path)


def local_registry(name):
    # Always opt-in to a named, regular local file; never fetch a URL or UNC share.
    if name.replace("\\", "/").startswith("//") or "://" in name:
        raise InvalidRegistry("use a local registry file, not a URL or network share")
    try:
        path = windows_local_path(name) if WINDOWS else Path(name).resolve(strict=True)
        if str(path).startswith(("//", "\\\\")) or not path.is_file():
            raise InvalidRegistry("use a local regular registry file")
        with path.open("rb") as fh:
            data = fh.read(LIMIT + 1)
    except (OSError, RuntimeError, ValueError) as error:
        if isinstance(error, InvalidRegistry):
            raise
        raise InvalidRegistry("could not read the local registry") from None
    if len(data) > LIMIT:
        raise InvalidRegistry("registry exceeds 64 KiB")
    try:
        return json.loads(data.decode("utf-8-sig"), object_pairs_hook=strict_object,
                          parse_constant=reject_constant)
    except InvalidRegistry:
        raise
    except (ValueError, RecursionError):
        raise InvalidRegistry("invalid UTF-8 JSON registry") from None


def canonical_catalog_url(value):
    def bad():
        raise InvalidRegistry("catalog_url needs a clean HTTPS catalog root, not credentials, a media file or a share link")
    if (not isinstance(value, str) or len(value) > 768 or not value.isascii()
            or re.search(r"[\x00-\x20\x7f@\\%?#]", value)):
        bad()
    try:
        u = urlsplit(value)
        host, port = u.hostname, u.port
    except ValueError:
        bad()
    if u.scheme != "https" or not host or u.username is not None or u.password is not None:
        bad()
    # A host label is not remotely verified by the parser. A future probe must
    # independently validate DNS and redirects for the chosen execution zone.
    host = host.removesuffix(".").lower()
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        bad()
    labels = host.split(".")
    if (len(labels) < 2 or len(host) > 253 or not all(HOST_LABEL.fullmatch(x) for x in labels)
            or re.fullmatch(r"\d+|0x[0-9a-f]+", labels[-1]) or labels[-1] == "localhost"):
        bad()
    if not re.fullmatch(r"[a-zA-Z0-9.-]+(?::[0-9]+)?", u.netloc) or port == 0:
        bad()
    # Only an unambiguous clean root: a future adapter supplies pagination at
    # request time. Tokens, query strings, and player URLs stay out of registries.
    path = u.path.rstrip("/")
    if (u.path and (not PATH.fullmatch(u.path) or "//" in u.path
                    or any(p in (".", "..") for p in u.path.split("/")))):
        bad()
    if Path(path).suffix.lower() in MEDIA_SUFFIXES:
        bad()
    return "https://" + host + (f":{port}" if port not in (None, 443) else "") + path


def checked_set(values, pattern, message, allowed=None):
    if (not isinstance(values, list) or not 1 <= len(values) <= 64
            or any(not isinstance(x, str) or not pattern.fullmatch(x)
                   or (allowed is not None and x not in allowed) for x in values)
            or len(set(values)) != len(values)):
        raise InvalidRegistry(message)
    return set(values)


def review(registry, *, use, territory, as_of):
    if not isinstance(registry, dict) or registry.keys() != REGISTRY_KEYS:
        raise InvalidRegistry("registry must contain only schema_version and sources")
    if type(registry["schema_version"]) is not int or registry["schema_version"] != 1:
        raise InvalidRegistry("unsupported schema_version")
    rows = registry["sources"]
    if not isinstance(rows, list) or len(rows) > MAX_ENTRIES:
        raise InvalidRegistry("sources must be an array of at most 128 entries")
    if use not in USES or not isinstance(territory, str) or not REGION.fullmatch(territory):
        raise InvalidRegistry("select household or qa and a two-letter uppercase territory")
    ids, endpoints, report = set(), set(), []
    for i, row in enumerate(rows, start=1):
        try:
            if not isinstance(row, dict) or row.keys() != ENTRY_KEYS:
                raise InvalidRegistry("incorrect entry fields; never add credentials")
            ident, kind, zone = row["id"], row["kind"], row["execution_zone"]
            if not isinstance(ident, str) or not SLUG.fullmatch(ident) or ident in ids:
                raise InvalidRegistry("invalid or duplicate source id")
            if type(row["enabled"]) is not bool:
                raise InvalidRegistry("enabled must be explicitly true or false")
            if not isinstance(kind, str) or kind not in TIERS or zone not in ZONES:
                raise InvalidRegistry("unknown catalog kind or execution zone")
            tier, bases = TIERS[kind]
            if kind in ("official_partner_catalog", "open_catalog") and zone != "approved_external":
                raise InvalidRegistry("partner and open catalogs require approved_external")
            endpoint = canonical_catalog_url(row["catalog_url"])
            if endpoint in endpoints:
                raise InvalidRegistry("duplicate normalized catalog root")
            rights = row["rights"]
            if not isinstance(rights, dict) or rights.keys() != RIGHTS_KEYS:
                raise InvalidRegistry("rights declaration is incomplete or has unknown fields")
            basis, ref = rights["basis"], rights["evidence_ref"]
            if not isinstance(basis, str) or basis not in bases or not isinstance(ref, str) or not EVIDENCE_REF.fullmatch(ref):
                raise InvalidRegistry("required matching rights basis and opaque ref: identifier")
            uses = checked_set(rights["uses"], SLUG, "invalid or duplicate rights uses", USES)
            territories = checked_set(rights["territories"], REGION, "invalid or duplicate rights territories")
            expires = None if rights["valid_through"] is None else date_value(rights["valid_through"])
        except InvalidRegistry as error:
            raise InvalidRegistry(f"sources[{i}]: {error}") from None
        ids.add(ident)
        endpoints.add(endpoint)
        reasons = []
        if not row["enabled"]:
            reasons.append("disabled_by_owner")
        if use not in uses or (kind == "open_catalog" and use != "qa"):
            reasons.append("use_out_of_scope")
        if territory not in territories:
            reasons.append("territory_out_of_scope")
        if expires is not None and expires < as_of:
            reasons.append("rights_declaration_expired")
        report.append({"id": ident, "kind": kind, "tier": tier, "execution_zone": zone,
                       "state": "excluded" if reasons else "candidate_unverified",
                       "reasons": reasons,
                       "next_review": [] if reasons else ["rights_evidence", "catalog_pagination", "authorized_playback"]})
    report.sort(key=lambda item: (item["state"] != "candidate_unverified", item["tier"], item["id"]))
    num = sum(item["state"] == "candidate_unverified" for item in report)
    return {"schema_version": 1, "report_kind": "local_intake_not_live",
            "territory": territory, "use": use, "as_of": as_of.isoformat(),
            "counts": {"candidates_unverified": num, "excluded": len(report) - num},
            "review": report}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--registry", required=True, help="private local registry JSON file; no URL")
    parser.add_argument("--use", required=True, choices=USES, help="requested use")
    parser.add_argument("--territory", required=True, help="requested two-letter uppercase territory")
    parser.add_argument("--as-of", help="audit date in YYYY-MM-DD; default local calendar date")
    args = parser.parse_args(argv)
    try:
        day = dt.date.today() if args.as_of is None else date_value(args.as_of)
        result = review(local_registry(args.registry), use=args.use, territory=args.territory, as_of=day)
    except InvalidRegistry as error:
        print(f"Registry rejected: {error}", file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
