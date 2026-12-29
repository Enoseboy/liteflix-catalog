"""Offline contract tests, independent of production discovery/probe workflows."""
import contextlib
import copy
from datetime import date
import importlib.util
import io
import json
from pathlib import Path, PureWindowsPath
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("source_registry", ROOT / "tools" / "source_registry.py")
REGISTRY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(REGISTRY)
AS_OF = date(2026, 12, 15)


def entry(ident="test-owned", kind="jellyfin", basis="owner_or_license", root="https://media.example.com/Items",
          zone="owner_network", enabled=True, uses=None, territories=None, valid_through=None):
    return {"id": ident, "enabled": enabled, "kind": kind, "catalog_url": root, "execution_zone": zone,
            "rights": {"basis": basis, "evidence_ref": "ref:private-test-record",
                       "uses": ["household", "qa"] if uses is None else uses,
                       "territories": ["CN"] if territories is None else territories,
                       "valid_through": valid_through}}


def registry(*entries):
    return {"schema_version": 1, "sources": list(entries)}


def review(*entries, use="household", territory="CN"):
    return REGISTRY.review(registry(*entries), use=use, territory=territory, as_of=AS_OF)


class SourceRegistryTests(unittest.TestCase):
    @unittest.skipUnless(sys.platform == "win32", "Windows DOS device namespace")
    def test_redirected_drive_is_rejected_before_drive_probe(self):
        import ctypes

        api = ctypes.windll.kernel32
        for target in (r"\Device\Mup\server\share", r"\??\C:\alias", ""):
            def query(drive, buffer, size):
                self.assertEqual(drive, "Z:")
                buffer.value = target
                return len(target)

            with (self.subTest(target=target),
                  patch.object(api, "QueryDosDeviceW", side_effect=query),
                  patch.object(api, "GetDriveTypeW", side_effect=AssertionError),
                  patch.object(api, "GetFileAttributesW", side_effect=AssertionError)):
                with self.assertRaises(REGISTRY.InvalidRegistry):
                    REGISTRY.local_registry(r"Z:\registry.json")

    def test_windows_rejects_unsafe_paths_before_following_them(self):
        file = PureWindowsPath(r"Z:\inputs\private\registry.json")
        inputs = file.parent.parent
        for label, drive_type, expected in (
            ("mapped", 4, []),
            ("unknown", 0, []),
            ("missing root", 1, []),
            ("directory junction", 3, [inputs]),
            ("file symlink", 3, [inputs, file.parent, file]),
        ):
            def attributes(path):
                normal = 0x80 if path == file else 0x10
                return normal | (0x400 if expected and path == expected[-1] else 0)

            with self.subTest(label=label), contextlib.ExitStack() as stack:
                stack.enter_context(patch.object(REGISTRY, "WINDOWS", True, create=True))
                drive = stack.enter_context(patch.object(
                    REGISTRY, "windows_drive_type", return_value=drive_type, create=True))
                attrs = stack.enter_context(patch.object(
                    REGISTRY, "windows_attributes", side_effect=attributes, create=True))
                for method in ("resolve", "stat", "open", "readlink", "is_file"):
                    stack.enter_context(patch.object(Path, method, side_effect=AssertionError(method)))
                stack.enter_context(patch("builtins.open", side_effect=AssertionError("open")))
                with self.assertRaises(REGISTRY.InvalidRegistry):
                    REGISTRY.local_registry(str(file))
                drive.assert_called_once_with(file.anchor)
                self.assertEqual([c.args[0] for c in attrs.call_args_list], expected)

    def test_mixed_unc_prefixes_rejected_before_resolution(self):
        for name in (r"\/host/share/config.json", r"/\host\share\config.json"):
            with self.subTest(name=name), patch.object(Path, "resolve", side_effect=OSError) as resolve:
                with self.assertRaises(REGISTRY.InvalidRegistry):
                    REGISTRY.local_registry(name)
                resolve.assert_not_called()

    def test_cli_oversized_integer_is_redacted(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "private-marker.json"
            p.write_text('{"schema_version":' + "9" * 5000 + ',"sources":[]}', encoding="utf-8")
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                status = REGISTRY.main(["--registry", str(p), "--use", "qa", "--territory", "CN"])
            self.assertEqual(status, 2)
            self.assertEqual(out.getvalue(), "")
            for marker in ("Traceback", "private-marker", str(p), "9" * 20):
                self.assertNotIn(marker, err.getvalue())

    def test_oversized_integer_process_exit_code(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "private-marker.json"
            path.write_text('{"schema_version":' + "9" * 5000 + ',"sources":[]}', encoding="utf-8")
            result = subprocess.run(
                [sys.executable, "-I", str(ROOT / "tools" / "source_registry.py"),
                 "--registry", str(path), "--use", "qa", "--territory", "CN"],
                capture_output=True, text=True, timeout=15,
            )
            self.assertEqual(result.returncode, 2)
            self.assertEqual(result.stdout, "")
            self.assertTrue(result.stderr.startswith("Registry rejected: "))
            for marker in ("Traceback", "private-marker", str(path), "9" * 20):
                self.assertNotIn(marker, result.stderr)

    def test_direct_video_suffixes_rejected_with_optional_slash(self):
        for suffix in ("avi", "flv", "m4v"):
            for ending in (suffix, suffix.upper() + "/"):
                with self.subTest(ending=ending), self.assertRaises(REGISTRY.InvalidRegistry):
                    review(entry(root="https://media.example.com/video." + ending))

    def test_expected_priority_and_redacted_deterministic_report(self):
        items = [
            entry("public-works", "open_catalog", "public_domain",
                  "https://archives.example.com/movies", "approved_external"),
            entry("emby-home", "emby", "owner_or_license", "https://emby.example.com/api"),
            entry("partner-a", "official_partner_catalog", "partner_license",
                  "https://provider.example.com/catalog", "approved_external"),
            entry("jellyfin-home"),
        ]
        report = review(*items, use="qa")
        self.assertEqual([e["id"] for e in report["review"]],
                         ["emby-home", "jellyfin-home", "partner-a", "public-works"])
        self.assertEqual(report, review(*reversed(items), use="qa"))
        self.assertEqual(report["counts"], {"candidates_unverified": 4, "excluded": 0})
        self.assertTrue(all(e["state"] == "candidate_unverified" for e in report["review"]))
        raw = json.dumps(report)
        for needle in ("https://", "private-test-record", '"catalog_url"', '"rights"', '"playable"'):
            self.assertNotIn(needle, raw)

    def test_empty_input_produces_no_candidates(self):
        self.assertEqual(review()["counts"], {"candidates_unverified": 0, "excluded": 0})

    def test_disabled_and_scope_and_expiry_with_inclusive_date(self):
        items = [
            entry("disabled-a", root="https://off.example.com", enabled=False),
            entry("wrong-region", root="https://region.example.com", territories=["US"]),
            entry("expired", root="https://expired.example.com", valid_through="2026-12-14"),
            entry("expires-today", root="https://today.example.com", valid_through="2026-12-15"),
            entry("qa-only", root="https://qa.example.com", uses=["qa"]),
            entry("public-works", "open_catalog", "open_license",
                  "https://archives.example.com/movies", "approved_external"),
        ]
        report = review(*items)
        self.assertEqual(report["counts"], {"candidates_unverified": 1, "excluded": 5})
        by_id = {row["id"]: row for row in report["review"]}
        for ident, reason in {"disabled-a": "disabled_by_owner", "wrong-region": "territory_out_of_scope",
                              "expired": "rights_declaration_expired", "qa-only": "use_out_of_scope",
                              "public-works": "use_out_of_scope"}.items():
            self.assertEqual(by_id[ident]["reasons"], [reason])
            self.assertEqual(by_id[ident]["next_review"], [])

    def test_kind_rights_and_network_zone_must_match(self):
        cases = [entry(kind="some-scraper"), entry(kind="emby", basis="unverified"),
                 entry(kind="official_partner_catalog", basis="partner_license", zone="owner_network"),
                 entry(kind="jellyfin", basis="open_license")]
        for case in cases:
            with self.subTest(case=case["kind"]), self.assertRaises(REGISTRY.InvalidRegistry):
                review(case)

    def test_url_input_does_not_merge_distinct_catalog_paths(self):
        report = review(entry("one", root="https://Media.Example.com:443/catalog/"),
                        entry("two", root="https://media.example.com/catalog-other/"))
        self.assertEqual(report["counts"]["candidates_unverified"], 2)
        self.assertEqual(REGISTRY.canonical_catalog_url("HTTPS://MEDIA.Example.com.:443/catalog/"),
                         "https://media.example.com/catalog")
        self.assertEqual(REGISTRY.canonical_catalog_url("https://box.home.arpa:8920/jellyfin"),
                         "https://box.home.arpa:8920/jellyfin")

    def test_duplicate_normalized_endpoint_even_if_disabled(self):
        with self.assertRaisesRegex(REGISTRY.InvalidRegistry, "duplicate normalized"):
            review(entry("one", root="https://MEDIA.example.com.:0443/catalog/"),
                   entry("two", root="https://media.example.com/catalog", enabled=False))

    def test_duplicate_id_with_two_endpoints_is_rejected(self):
        with self.assertRaisesRegex(REGISTRY.InvalidRegistry, "duplicate source id"):
            review(entry("same"), entry("same", root="https://another.example.com/catalog"))

    def test_rejects_mixed_direct_and_ambiguous_urls(self):
        bad = [
            "http://media.example.com/items", "ftp://media.example.com/catalog",
            "https://u:p@media.example.com/catalog", "https://media.example.com?token=example",
            "https://media.example.com/catalog?", "https://media.example.com/catalog#",
            "https://media.example.com/watch/v.m3u8", "https://media.example.com/watch/v.MP4/",
            "https:///media.example.com", "https://[::1]/x", "https://127.0.0.1/x",
            "https://0x7f.0.0.0x1/x", "https://local.home.localhost",
            "https://media.example.com:0/x", "https://media.example.com:65536/x",
            "https://media.example.com:/x", "https://media.example.com/a/../b",
            r"https://media.example.com\@other.example.com", "https://media.example.com/%2fother",
            "https://media.example.com/catalog//", "https://media.example.com/a\n",
            "https://media.example.com/a b", "https://media.example.com/目录",
        ]
        for value in bad:
            with self.subTest(value=value), self.assertRaises(REGISTRY.InvalidRegistry):
                review(entry(root=value))

    def test_invalid_structure_does_not_coerce_bool_dates_or_counts(self):
        wrong = []
        for k, value in [("enabled", 1), ("id", "Right ID"), ("kind", []), ("execution_zone", {})]:
            item = copy.deepcopy(entry())
            item[k] = value
            wrong.append(registry(item))
        item = entry(valid_through="2026-02-30")
        wrong.extend([registry(item), registry(entry(uses=[])), registry(entry(territories=["cn"])),
                      registry(entry(uses=["qa", "qa"])), {"schema_version": True, "sources": []},
                      {"schema_version": 1, "sources": [["nested"]]}, registry(*[entry()] * 129)])
        for case in wrong:
            with self.subTest(case=str(case)[:160]), self.assertRaises(REGISTRY.InvalidRegistry):
                REGISTRY.review(case, use="household", territory="CN", as_of=AS_OF)

    def test_missing_evidence_and_unexpected_secret_fields_are_rejected(self):
        one = entry()
        two = copy.deepcopy(one)
        two["password"] = "sensitive-marker"
        one["rights"]["evidence_ref"] = "https://example.com/private"
        for bad in (one, two):
            with self.assertRaises(REGISTRY.InvalidRegistry) as result:
                review(bad)
            self.assertNotIn("sensitive-marker", str(result.exception))
            self.assertNotIn("https://", str(result.exception))

    def test_cli_success_has_zero_network_access_and_stays_local(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "inputs.json"
            p.write_text(json.dumps(registry(entry())), encoding="utf-8")
            out, err = io.StringIO(), io.StringIO()
            with (contextlib.redirect_stdout(out), contextlib.redirect_stderr(err),
                  patch.object(socket, "socket", side_effect=AssertionError("network not allowed")),
                  patch.object(socket, "getaddrinfo", side_effect=AssertionError("DNS not allowed"))):
                status = REGISTRY.main(["--registry", str(p), "--use", "household",
                                        "--territory", "CN", "--as-of", "2026-12-15"])
            self.assertEqual(status, 0, err.getvalue())
            self.assertEqual(list(Path(td).iterdir()), [p])
            self.assertEqual(json.loads(out.getvalue())["report_kind"], "local_intake_not_live")

    def test_bad_json_and_duplicate_keys_cannot_leak_values_or_write_partial_report(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "inputs.json"
            fixtures = [
                b'{"schema_version":1,"schema_version":1,"sources":[]}',
                b'{"schema_version":1,"sources":[NaN]}',
                b'{"schema_version":1,"sources":[private-marker]}',
                b"\xffbad-utf8",
                b" " * (REGISTRY.LIMIT + 1),
                json.dumps(registry(entry(root="https://test.example.com/?token=private-marker"))).encode(),
            ]
            for data in fixtures:
                with self.subTest(data=data[:50]):
                    p.write_bytes(data)
                    out, err = io.StringIO(), io.StringIO()
                    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                        status = REGISTRY.main(["--registry", str(p), "--use", "qa", "--territory", "CN"])
                    self.assertEqual(status, 2)
                    self.assertEqual(out.getvalue(), "")
                    self.assertNotIn("private-marker", err.getvalue())
                    self.assertNotIn(str(p), err.getvalue())

    def test_with_default_example_nothing_gets_listed_as_active(self):
        fname = ROOT / "docs" / "debug" / "fixtures" / "source-registry.example.json"
        data = REGISTRY.local_registry(str(fname))
        checked = REGISTRY.review(data, use="qa", territory="CN", as_of=AS_OF)
        self.assertEqual(checked["counts"]["candidates_unverified"], 0)
        self.assertEqual(checked["counts"]["excluded"], 4)

    def test_registry_url_and_windows_unc_are_not_read(self):
        for name in ("https://example.com/registry.json", r"\\host\share\registry.json", "//host/share/config.json"):
            with self.subTest(name=name), self.assertRaises(REGISTRY.InvalidRegistry):
                REGISTRY.local_registry(name)


if __name__ == "__main__":
    unittest.main()
