"""Offline synthetic fixtures only; no URLs are fetched and no fixtures are playable."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from source_verification_shadow import assess


def manifest(uri="clip1.ts", uri2="clip2.ts"):
    return "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\n" + uri + "\n#EXTINF:6,\n" + uri2 + "\n"


def fixture(envelope="synthetic"):
    ts_prefix = (b"\x47" + bytes(187)) * 3
    return {
        "candidate_id": "demo",
        "evidence_kind": envelope,
        "catalog": {"http_status": 200, "pages": [["t1", "t2"], ["t3"]], "sample_item_id": "t1",
                    "detail_item_id": "t1", "playback_entry_present": True},
        "delivery": {
            "sample_item_id": "t1",
            "manifest": {"http_status": 200, "text": manifest()},
            "segments": [{"uri": uri, "http_status": 206, "prefix_hex": ts_prefix.hex()}
                         for uri in ("clip1.ts", "clip2.ts")]
        },
        "client": {"sample_item_id": "t1", "platform": "android", "observation": "device_manual",
                   "frames_presented": 22000, "media_seconds_advanced": 900, "observed_height": 1080,
                   "startup_ms": 3000, "rebuffer_ms": 4500, "recovery_ms": 5000,
                   "seek_ok": True, "resume_ok": True, "network": "target_wifi", "cache": "warm"}
    }


class ShadowVerification(unittest.TestCase):
    def assert_reason(self, data, stage, reason):
        self.assertEqual(assess(data)[stage]["reason"], reason)

    def test_catalog_listing_and_detail(self):
        data = fixture()
        self.assert_reason(data, "catalog", "catalog_two_pages_and_detail")
        data["catalog"]["pages"][1] = ["t1"]
        self.assert_reason(data, "catalog", "catalog_pagination_repeats_items")
        data["catalog"]["pages"][1] = ["t3"]
        data["catalog"]["detail_item_id"] = "wrong-title"
        self.assert_reason(data, "catalog", "catalog_detail_missing_entry")

    def test_playlist_prefix_not_client_playback(self):
        data = fixture()
        self.assert_reason(data, "delivery", "two_hls_segment_prefixes_only")
        self.assert_reason(data, "client", "synthetic_cannot_verify_client")

    def test_html_false_positive(self):
        data = fixture()
        data["delivery"]["manifest"]["text"] = "<h2>#EXTM3U login required</h2>"
        self.assert_reason(data, "delivery", "manifest_not_hls")
        data["delivery"]["manifest"]["text"] = "#EXTM3U\n<html>login</html>"
        self.assert_reason(data, "delivery", "manifest_not_hls")

    def test_empty_or_unpaired_media_manifest(self):
        data = fixture()
        for candidate in ("", "#EXTM3U\n", "#EXTM3U\n#EXTINF:6,\n", "#EXTM3U\n#EXTINF:NaN,\nclip1.ts"):
            data["delivery"]["manifest"]["text"] = candidate
            self.assertEqual(assess(data)["delivery"]["status"], "fail")

    def test_master_variant_and_fmp4_prefix(self):
        data = fixture()
        data["delivery"]["manifest"]["text"] = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1920x1080\nhd.m3u8\n"
        self.assert_reason(data, "delivery", "no_variant_evidence")
        data["delivery"]["variant"] = {"uri": "sd.m3u8", "http_status": 200, "text": manifest()}
        self.assert_reason(data, "delivery", "variant_not_listed")
        data["delivery"]["variant"]["uri"] = "hd.m3u8"
        data["delivery"]["segments"][1]["prefix_hex"] = b"\x00\x00\x00\x18styp".hex()
        self.assert_reason(data, "delivery", "two_hls_segment_prefixes_only")
        self.assert_reason(data, "client", "synthetic_cannot_verify_client")

    def test_segment_timeout_http_error_and_deceptive_success(self):
        data = fixture()
        sub = data["delivery"]["segments"][0]
        sub["timeout"] = True
        self.assert_reason(data, "delivery", "segment_timeout")
        sub["timeout"] = False
        sub["http_status"] = 403
        self.assert_reason(data, "delivery", "segment_http")
        sub["http_status"] = 200
        sub["prefix_hex"] = b"<html>unavailable</html>".hex()
        self.assert_reason(data, "delivery", "segment_not_media_prefix")

    def test_segment_cannot_be_reused_or_unlisted(self):
        data = fixture()
        data["delivery"]["segments"][1]["uri"] = data["delivery"]["segments"][0]["uri"]
        self.assert_reason(data, "delivery", "segment_unlisted_or_duplicate")
        data["delivery"]["segments"][1]["uri"] = "no-such-segment"
        self.assert_reason(data, "delivery", "segment_unlisted_or_duplicate")

    def test_encrypted_manifest_does_not_try_to_access_key(self):
        data = fixture()
        data["delivery"]["manifest"]["text"] = manifest().replace(
            "#EXTM3U", "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"dont-access.key\"")
        self.assert_reason(data, "delivery", "unsupported_encryption")

    def test_client_observation_thresholds(self):
        # Counterfactual observation to exercise grading, not a real device test.
        data = fixture("authorized_local")
        self.assert_reason(data, "client", "single_reported_android_sample_not_catalog_guarantee")
        client = data["client"]
        for key, value in (("observed_height", 720), ("startup_ms", 3001), ("recovery_ms", 5001),
                           ("frames_presented", 0), ("media_seconds_advanced", 899)):
            old = client[key]
            client[key] = value
            self.assertEqual(assess(data)["client"]["status"], "fail")
            client[key] = old
        client["network"] = "simulated"
        self.assert_reason(data, "client", "target_network_not_observed")

    def test_stages_cannot_be_backed_by_different_title_evidence(self):
        data = fixture("authorized_local")
        data["delivery"]["sample_item_id"] = "t2"
        data["client"]["sample_item_id"] = "t3"
        for stage in ("delivery", "client"):
            self.assert_reason(data, stage, "sample_item_mismatch")

    def test_cli_redacts_input_and_leaves_live_contracts_alone(self):
        data = fixture()
        token = "fake-secret-marker"
        data["catalog"]["unexpected_link"] = "example.invalid/" + token
        names = ("sources.json", "live.json", "catalog.json", "candidates.json", "nurture.json", "latest.json")
        snapshots = lambda: {n: hashlib.sha256((ROOT / n).read_bytes()).digest() for n in names}
        before = snapshots()
        args = [sys.executable, str(ROOT / "tools/source_verification_shadow.py"), "-"]
        run = subprocess.run(args, input=json.dumps(data), text=True, cwd=ROOT, capture_output=True, check=True)
        self.assertNotIn(token, run.stdout + run.stderr)
        self.assertEqual(json.loads(run.stdout)["mode"], "shadow_report_only")
        self.assertEqual(snapshots(), before)
        run = subprocess.run(args, input="{ " + token, text=True, cwd=ROOT, capture_output=True)
        self.assertNotIn(token, run.stdout + run.stderr)
        self.assertEqual(run.returncode, 2)


if __name__ == "__main__":
    unittest.main()
