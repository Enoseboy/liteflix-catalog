"""No network needed. Run with: python tests/probe_sources_kind_test.py

probe_sources.py 每日测 sources.json 里的站。非苹果 CMS 的源（kind 不是 cms，例如 gddyrs）
不能被 /api.php/provide/vod 的 404 误判成死站、在第 3 天被搬进养源池；写回时 kind 字段也不能丢。
"""
import importlib.util
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("probe_sources", ROOT / "scripts" / "probe_sources.py")
probe_sources = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe_sources)


class KindSkipTests(unittest.TestCase):
    def test_non_cms_kind_is_kept_without_http(self):
        site = {"id": "gddyrs", "name": "人生", "api": "https://gddyrs.cc", "kind": "gddyrs", "on": True}
        r = probe_sources.check(site)
        self.assertTrue(r["alive"])
        self.assertIn("gddyrs", r["why"])
        self.assertEqual(r["kind"], "gddyrs")
        self.assertEqual(r["api"], "https://gddyrs.cc")

    def test_missing_kind_still_means_cms(self):
        called = []
        real_search = probe_sources.search
        probe_sources.search = lambda api, word: called.append((api, word)) or (True, "stub", None)
        try:
            r = probe_sources.check({"id": "x", "name": "x", "api": "https://x.invalid", "on": True})
        finally:
            probe_sources.search = real_search
        self.assertTrue(r["alive"])
        self.assertTrue(called)


if __name__ == "__main__":
    unittest.main()
