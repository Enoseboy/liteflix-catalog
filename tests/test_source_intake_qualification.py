"""Offline end-to-end contract tests. Every title, byte prefix and device datum is synthetic."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from test_source_verification_shadow import fixture

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from source_intake_qualification import qualify
from source_registry import date_value

DAY = date_value("2026-12-15")


def case(ident="demo", kind="synthetic"):
    registry = {"id": ident, "enabled": True, "kind": "jellyfin",
                "execution_zone": "owner_network",
                "catalog_url": f"https://{ident}.test/library-private-root",
                "rights": {"basis": "owner_or_license", "evidence_ref": f"ref:rights-{ident}",
                           "valid_through": "2026-12-31", "uses": ["household"], "territories": ["CN"]}}
    evidence = fixture(kind)
    evidence["candidate_id"] = ident
    evidence["client"]["tested_on"] = "2026-12-14"
    evidence["delivery"]["variant"] = {**evidence["delivery"]["manifest"], "uri": "test-hd.m3u8"}
    evidence["delivery"]["manifest"]["text"] = (
        "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1920x1080\ntest-hd.m3u8\n")
    row = {"candidate_id": ident, "evidence": evidence,
           "rights_review": {"evidence_ref": registry["rights"]["evidence_ref"], "use": "household",
                             "territory": "CN", "reviewed_on": "2026-12-13", "sample_item_id": "t1"},
           "dependencies": {"operator": f"org-{ident}", "origin": f"upstream-{ident}", "cdn": f"cdn-{ident}"}}
    return registry, row


def documents(*pairs):
    return ({"schema_version": 1, "sources": [item for item, _ in pairs]},
            {"schema_version": 1, "qualification": [row for _, row in pairs]})


def run(*pairs):
    registry, evidence = documents(*pairs)
    return qualify(registry, evidence, use="household", territory="CN", as_of=DAY)


class Qualification(unittest.TestCase):
    def test_complete_synthetic_catalog_to_variant_still_not_real_play(self):
        summary = run(case())
        self.assertIs(summary["automatic_promotion"], False)
        row = summary["candidates"][0]
        self.assertEqual(row["state"], "pending_review")
        self.assertEqual(row["stages"]["catalog"]["status"], "pass")
        self.assertEqual(row["stages"]["delivery"]["status"], "pass")
        self.assertEqual(row["stages"]["client"]["status"], "pending")
        self.assertEqual(row["reason_codes"], ["synthetic_not_device_evidence"])

    def test_missing_rights_and_unmatched_rights_ref_fail_closed(self):
        registry, row = case()
        note = row.pop("rights_review")
        self.assertEqual(run((registry, row))["candidates"][0]["reason_codes"], ["rights_review_missing"])
        row["rights_review"] = note
        row["rights_review"]["evidence_ref"] = "ref:different-license"
        out = run((registry, row))["candidates"][0]
        self.assertEqual(out["reason_codes"], ["rights_review_scope_mismatch"])
        self.assertNotIn("stages", out)
        row["rights_review"]["evidence_ref"] = registry["rights"]["evidence_ref"]
        row["rights_review"]["sample_item_id"] = "other-show"
        out = run((registry, row))["candidates"][0]
        self.assertEqual(out["reason_codes"], ["rights_review_sample_mismatch"])

    def test_expired_registry_excluded_before_assessment(self):
        registry, row = case()
        registry["rights"]["valid_through"] = "2026-12-14"
        result = run((registry, row))["candidates"][0]
        self.assertEqual(result["state"], "excluded")
        self.assertIn("rights_declaration_expired", result["reason_codes"])
        self.assertNotIn("stages", result)

    def test_stale_and_future_rights_review(self):
        registry, row = case()
        for day in ("2026-10-01", "2026-12-16"):
            with self.subTest(day=day):
                row["rights_review"]["reviewed_on"] = day
                result = run((registry, row))["candidates"][0]
                self.assertEqual(result["reason_codes"], ["rights_review_stale_or_future"])

    def test_unknown_rights_basis_and_invalid_dates_rejected(self):
        for value in ("not-approved", "partner_license"):
            reg, row = case()
            reg["rights"]["basis"] = value
            with self.assertRaises(ValueError):
                run((reg, row))
        reg, row = case()
        row["rights_review"]["reviewed_on"] = "2026-02-29"
        with self.assertRaises(ValueError):
            run((reg, row))

    def test_mismatched_unregistered_and_duplicate_candidate_rejected(self):
        reg, row = case()
        row["evidence"]["candidate_id"] = "mismatch"
        with self.assertRaises(ValueError):
            run((reg, row))
        row["candidate_id"] = "mismatch"
        with self.assertRaises(ValueError):
            run((reg, row))
        reg, row = case()
        reg2, _ = case("second")
        reg_doc, evidence_doc = documents((reg, row), (reg2, row))
        with self.assertRaises(ValueError):
            qualify(reg_doc, evidence_doc, use="household", territory="CN", as_of=DAY)

    def test_different_hosts_can_share_and_transitively_collapse_one_dependency_group(self):
        a, b, c, d = (case(name) for name in ("a", "b", "c", "d"))
        b[1]["dependencies"]["operator"] = a[1]["dependencies"]["operator"]
        c[1]["dependencies"]["cdn"] = b[1]["dependencies"]["cdn"]
        result = {row["candidate_id"]: row for row in run(a, b, c, d)["candidates"]}
        self.assertEqual(result["a"]["independence"]["same_failure_group"], ["b", "c"])
        self.assertEqual(result["c"]["independence"]["same_failure_group"], ["a", "b"])
        self.assertEqual(result["d"]["independence"]["state"], "not_proven")
        raw = json.dumps(result)
        self.assertNotIn("org-a", raw)
        self.assertNotIn("cdn-b", raw)
        self.assertNotIn("library-private-root", raw)

    def test_manual_readiness_is_not_promoted_and_needs_fresh_observation(self):
        # Counterfactual data to check the contract, not an actual device measurement.
        reg, row = case(kind="authorized_local")
        application = run((reg, row))
        self.assertIs(application["automatic_promotion"], False)
        self.assertEqual(application["candidates"][0]["state"], "ready_for_manual_review")
        for tested_on in (None, "2026-12-07", "2026-12-12", "2026-12-16"):
            row["evidence"]["client"].update(tested_on=tested_on)
            self.assertEqual(run((reg, row))["candidates"][0]["reason_codes"], ["device_evidence_missing_or_stale"])
        row["evidence"]["client"]["tested_on"] = "2026-12-14"
        row.pop("dependencies")
        self.assertEqual(run((reg, row))["candidates"][0]["reason_codes"], ["dependency_evidence_missing"])

    def test_raw_urls_and_unexpected_fields_rejected(self):
        reg, row = case()
        old = row["evidence"]["delivery"]["variant"]["text"]
        for bad in ("https://media.test/example.ts", "relative.ts?auth=012345"):
            row["evidence"]["delivery"]["variant"]["text"] = old.replace("clip1.ts", bad)
            with self.assertRaises(ValueError):
                run((reg, row))
        row["evidence"]["delivery"]["variant"]["text"] = old
        row["evidence"]["catalog"]["credentials"] = "private-fake"
        with self.assertRaises(ValueError):
            run((reg, row))

    def test_no_evidence_does_not_enable_any_candidate(self):
        reg, _ = case()
        reg_doc, ev_doc = documents()
        reg_doc["sources"].append(reg)
        self.assertEqual(qualify(reg_doc, ev_doc, use="household", territory="CN", as_of=DAY)
                         ["candidates"][0]["reason_codes"], ["no_evidence"])

    def test_cli_redaction_and_no_website_side_effect(self):
        reg, ev = documents(case("demo"))
        names = ("sources.json", "live.json", "catalog.json", "candidates.json", "nurture.json", "latest.json")
        snapshots = lambda: {path: hashlib.sha256((ROOT / path).read_bytes()).digest() for path in names}
        before = snapshots()
        with TemporaryDirectory() as tmp:
            a, b = Path(tmp) / "registry.json", Path(tmp) / "evidence.json"
            a.write_text(json.dumps(reg), encoding="utf8")
            b.write_text(json.dumps(ev), encoding="utf8")
            args = [sys.executable, "-B", str(ROOT / "tools/source_intake_qualification.py"),
                    "--registry", str(a), "--evidence", str(b), "--use", "household", "--territory", "CN",
                    "--as-of", DAY.isoformat()]
            ok = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, check=True)
            self.assertFalse(json.loads(ok.stdout)["automatic_promotion"])
            self.assertNotIn("demo.test", ok.stdout)
            self.assertNotIn("rights-demo", ok.stdout)
            b.write_text("{bad private candidate data", encoding="utf8")
            broken = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, check=False)
            self.assertEqual(broken.returncode, 2)
            self.assertNotIn("private candidate data", broken.stderr)
        self.assertEqual(snapshots(), before)


if __name__ == "__main__":
    unittest.main()
