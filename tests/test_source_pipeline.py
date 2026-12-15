"""Synthetic, offline fixtures only. No real host, account, stream, or device required."""
import copy
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import discover_sources as d, probe_sources as vod, probe_live as live

API = "https://api.example"
MEDIA = "https://media.example"
META = "https://meta.example"
CORS = {"Access-Control-Allow-Origin": d.ORIGIN}
STAR = {"Access-Control-Allow-Origin": "*"}
HLS = b"#EXTM3U\n#EXTINF:10,\nseg.ts\n#EXT-X-ENDLIST\n"
MASTER = b"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4000\nkid.m3u8"
GRANT = {"kind": "cms", "endpoint": API, "public": True, "basis": "fixture",
         "until": "2099-12-31", "media_origins": [MEDIA]}


def encode(data):
    return json.dumps(data, ensure_ascii=False).encode()


def site(i):
    return dict(id="s%d" % i, name="sample", api="https://s%d.example" % i, on=True)


def channel(i, name="CCTV-9"):
    return dict(name=name, group="news", url=MEDIA + "/%d.m3u8" % i)


def grants_for(*rows):
    return {(d.key("cms", row["api"]) if "api" in row else d.key("live", row["url"])): {MEDIA}
            for row in rows if "api" in row or "url" in row}


def doc(sites):
    return {"version": 1, "help": ["fixture"], "sites": sites, "fail": {}, "checked": ""}


class Wire:
    def __init__(self, routes):
        self.routes = routes
        self.calls = []

    def __call__(self, url, headers, limit, timeout):
        self.calls.append((url, headers, limit))
        status, meta, data = self.routes[url]
        return status, meta, data[:limit]


class Discovery(unittest.TestCase):
    def test_bom_comments_gb_and_embedded_urls(self):
        text = '{\n // whole line\n "x":"https://site.example/a//中文"}'
        for codec in ("utf-8-sig", "utf-8", "gb18030"):
            self.assertEqual(d.parse_json(text.encode(codec))["x"], "https://site.example/a//中文")
        with self.assertRaises(d.Reject):
            d.parse_json(b'{"x":4} // not a whole line')

    def test_multirepo_depth_cycle_and_failure_isolation(self):
        def repo(n):
            return (200, {}, encode({"urls": [{"url": META + "/" + str(n + 1)}, META + "/0"],
                                     "sites": [{"type": "1", "api": site(n)["api"] + "/provide/vod"}]}))

        wire = Wire({META + "/0": repo(0), META + "/1": repo(1), META + "/2": repo(2),
                     META + "/bad": (429, {}, b"")})
        pool = {"cms": [site(8)], "live": [channel(0)], "generated": "old"}
        stats = d.discover(pool, doc([site(1)]), {}, [("bad", META + "/bad"), ("ok", META + "/0")],
                           grants_for(site(0)), transport=wire, no_pre=True)
        self.assertEqual(stats["bad"]["http_429"], 1)
        self.assertEqual(stats["ok"]["parsed"], 3)
        self.assertEqual(stats["ok"]["new_cms"], 2)
        self.assertEqual([s["api"] for s in pool["cms"]], [site(8)["api"], site(0)["api"]])
        self.assertEqual(pool["live"], [channel(0)])
        self.assertNotIn(site(2)["api"], json.dumps(pool))
        old = copy.deepcopy(pool["registry"])
        d.discover(pool, {}, {}, [], {}, transport=wire)
        for k, rec in old.items():
            self.assertEqual(rec["first_seen"], pool["registry"][k]["first_seen"])

    def test_type_path_https_blocklists_no_broad_se(self):
        good = "https://SErver.example:8443/path/api.php/provide/vod/"
        sites = [dict(type=1, api=good), dict(type="1", api=API + "/provide/vod?ac=list")]
        for bad in (dict(type=True), dict(type=3), dict(jar="x"), dict(key="csp_foo"),
                    dict(ext="foo.js"), dict(ext="foo.py"), dict(name="成人"),
                    dict(api="/provide/vod"), dict(api="http://site.example/provide/vod"),
                    dict(api="https://0472.org/provide/vod"), dict(api=API)):
            sites.append({**sites[0], **bad})
        items, _ = d.harvest(encode({"sites": sites}))
        self.assertEqual([r["api"] for _, r in items], ["https://server.example:8443", API])

    def test_live_m3u_and_private_token_redaction(self):
        body = ('#EXTM3U\n#EXTINF:-1 group-title="测试",央视 [HD]\n'
                'https://media.example/a?token=private\n#EXTINF:-1,湖南卫视\nhttp://media.example/b')
        wire = Wire({META: (200, {}, body.encode("gb18030"))})
        pool = {}
        result = d.discover(pool, {}, {}, [("test", META)], {}, transport=wire)
        self.assertEqual(result["test"]["new_live"], 1)
        self.assertNotIn("private", json.dumps(pool))
        self.assertEqual(len(wire.calls), 1)

    def test_private_url_redirect_and_rebinding(self):
        for value in ("http://a.example", "https://localhost", "https://127.1", "https://[::1]",
                      "https://169.254.169.254", "https://u:p@site.example", "https://10.0.0.1",
                      "https://[::ffff:127.0.0.1]", "https://0x7f.0.0.1", "https://100.64.0.1"):
            self.assertIsNone(d.norm_api(value))
        w = Wire({API: (302, {"location": "https://169.254.169.254"}, b"")})
        with self.assertRaises(d.Reject):
            d.fetch(API, allowed={API}, transport=w)
        self.assertEqual(len(w.calls), 1)
        with patch.object(d.socket, "getaddrinfo", return_value=[
                (2, 1, 6, "", ("8.8.8.8", 443)), (2, 1, 6, "", ("192.168.1.1", 443))]), \
                patch.object(d.socket, "socket") as connect:
            with self.assertRaisesRegex(d.Reject, "unsafe_ip"):
                d.fetch(API, allowed={API})
            connect.assert_not_called()

    def test_rights_fail_closed(self):
        with patch.dict(os.environ, {"LITEFLIX_RIGHTS_FILE": ""}):
            for bad in (dict(until="2020-01-01"), dict(public=False), dict(basis=""),
                        dict(media_origins=[]), dict(endpoint="https://127.0.0.1")):
                with patch.object(d, "APPROVED", [{**GRANT, **bad}]):
                    self.assertFalse(d.permissions())
            with patch.object(d, "APPROVED", [GRANT]):
                self.assertEqual(d.permissions()[d.key("cms", API)], {MEDIA})


class Playback(unittest.TestCase):
    def setUp(self):
        self.routes = {
            MEDIA: (302, {**CORS, "Location": "/a/main"}, b""),
            MEDIA + "/a/main": (200, STAR, MASTER),
            MEDIA + "/a/kid.m3u8": (302, {**STAR, "Location": "/b/v.m3u8"}, b""),
            MEDIA + "/b/v.m3u8": (200, CORS, HLS.replace(b"#EXTINF", (
                b'#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXT-X-MAP:URI="init"\n#EXTINF'))),
            MEDIA + "/b/key": (200, CORS, b"k" * 16),
            MEDIA + "/b/init": (200, STAR, b"header"),
            MEDIA + "/b/seg.ts": (206, STAR, b"segment" * 3000),
        }

    def test_redirect_relative_key_map_range(self):
        wire = Wire(self.routes)
        vod.verify_play(MEDIA, {MEDIA}, wire)
        self.assertEqual(len(wire.calls), 7)
        self.assertTrue(all(h["Origin"] == d.ORIGIN and h["User-Agent"]
                            and h["Accept-Language"] for _, h, _ in wire.calls))
        self.assertEqual(wire.calls[-1][1]["Range"], "bytes=0-1023")
        self.assertEqual(wire.calls[-1][2], 1024)

    def test_cors_each_stage(self):
        for address, (code, headers, data) in self.routes.items():
            for bad in ("https://other.example", "", d.ORIGIN + "/", "*, " + d.ORIGIN):
                changed = {**headers, "Access-Control-Allow-Origin": bad}
                wire = Wire({**self.routes, address: (code, changed, data)})
                with self.subTest(address=address), self.assertRaisesRegex(d.Reject, "cors"):
                    vod.verify_play(MEDIA, {MEDIA}, wire)

    def test_invalid_or_empty_responses(self):
        for part, code, data, cause in [("/b/key", 404, b"", "key:http_404"),
                                        ("/b/key", 200, b"x", "key:size"),
                                        ("/b/init", 200, b"", "map:empty"),
                                        ("/b/seg.ts", 200, b"", "segment:empty"),
                                        ("/b/seg.ts", 200, b"<html>", "segment:empty"),
                                        ("/a/main", 206, MASTER, "manifest:http_206"),
                                        ("/a/main", 200, b"#EXTM3U", "manifest:no_uri"),
                                        ("/a/main", 200, b"bogus", "manifest:format")]:
            w = Wire({**self.routes, MEDIA + part: (code, CORS, data)})
            with self.assertRaisesRegex(d.Reject, cause):
                vod.verify_play(MEDIA, {MEDIA}, w)

    def test_loop_depth_and_media_origin(self):
        for uri in (b"/", b"https://unknown.example/m.m3u8", b"http://media.example/m.m3u8"):
            w = Wire({MEDIA + "/": (200, STAR, MASTER.replace(b"kid.m3u8", uri))})
            with self.assertRaises(d.Reject):
                vod.verify_play(MEDIA + "/", {MEDIA}, w)
            self.assertEqual(len(w.calls), 1)
        w = Wire({MEDIA + "/" + str(i): (200, STAR, MASTER.replace(b"kid.m3u8", str(i + 1).encode()))
                  for i in range(4)})
        with self.assertRaisesRegex(d.Reject, "manifest:depth"):
            vod.verify_play(MEDIA + "/0", {MEDIA}, w)

    def test_large_json_queries_multiple_hits_lines_and_episodes(self):
        api = API + "/api.php/provide/vod/?ac=detail&wd="
        words = [api + vod.quote(x) for x in vod.WORDS]
        records = [{"vod_name": "不相关"}, {"vod_name": "庆余年", "vod_play_url": "预告$" + MEDIA + "/x.m3u8"},
                   {"vod_name": "庆余年 第二季", "vod_play_from": "预告$$$one$$$two",
                    "vod_play_url": f"正片${MEDIA}/preview.m3u8$$$正片${MEDIA}/bad.m3u8"
                                    f"#第2集${MEDIA}/good.m3u8?q=x$$$1${MEDIA}/also-bad.m3u8"}]
        body = encode({"code": 1, "pad": "x" * 90000, "list": records})
        w = Wire({words[0]: (200, {}, b'{"code":1,"list":[]}'), words[1]: (200, {}, body),
                  MEDIA + "/bad.m3u8": (404, {}, b""),
                  MEDIA + "/also-bad.m3u8": (200, {}, HLS),
                  MEDIA + "/good.m3u8?q=x": (200, STAR, HLS),
                  MEDIA + "/seg.ts": (200, CORS, b"ok")})
        r = vod.check({"api": API}, {MEDIA}, w)
        self.assertTrue(r["play_ok"] and r["api_alive"])
        self.assertEqual(len(w.calls), 6)

    def test_mismatches_trials_types_and_pages(self):
        for bad, expected in [({"vod_name": "无关"}, "no_match"), ({"type_name": "伦理"}, "no_match"),
                              ({"vod_play_url": "trailer$" + MEDIA + "/a.m3u8"}, "no_m3u8"),
                              ({"vod_play_url": "正片$" + MEDIA + "/m.mp4"}, "no_m3u8"),
                              ({"vod_play_url": "正片$" + MEDIA + "/play?url=x.m3u8"}, "no_m3u8")]:
            rows = [{"vod_name": "庆余年", "vod_play_url": "正片$" + MEDIA + "/a.m3u8", **bad}]
            with patch.object(vod, "search", return_value=rows):
                r = vod.check({"api": API}, {MEDIA}, Wire({}))
                self.assertTrue(r["api_alive"])
                self.assertFalse(r["play_ok"])
                self.assertIn(expected, r["why"])



class Integration(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        self.nursery = self.path / "nurture.json"
        env = patch.dict(os.environ, {"NURTURE_PATH": str(self.nursery), "LITEFLIX_RIGHTS_FILE": ""})
        env.start()
        self.addCleanup(env.stop)
        silent = redirect_stdout(io.StringIO())
        silent.__enter__()
        self.addCleanup(silent.__exit__, None, None, None)

    @staticmethod
    def success(*args):
        return {"play_ok": True, "api_alive": True, "why": "ok", "latency_ms": 14}

    @staticmethod
    def failure(*args):
        return {"play_ok": False, "api_alive": True, "why": "segment:cors", "latency_ms": 28}

    def test_full_active_does_not_starve_pending_preserves_contract(self):
        active = [site(i) for i in range(12)]
        cold = [site(i) for i in range(12, 15)]
        pool = {"cms": copy.deepcopy(cold)}
        grants = grants_for(*active, *cold)
        base = doc(active)
        selected = set()
        with patch.object(vod, "check", side_effect=self.success):
            for _ in range(3):
                _, results = vod.update(base, pool, grants, batch=1)
                self.assertEqual(len(results), 13)
                selected.update(k for k, (_, source, _) in results.items() if source == "pool")
        self.assertEqual(len(selected), 3)
        self.assertTrue(all(pool["registry"][k]["status"] == "wait_capacity" for k in selected))
        self.assertEqual(base, doc(active))
        self.assertEqual(pool["cms"], cold)

    def test_no_drop_untested_and_safe_id(self):
        row = {**site(2), "id": "坏 @Site", "extra": "omit", "api": site(2)["api"] + "/provide/vod"}
        base = doc([site(1)])
        base["fail"]["s1"] = 2
        pool = {"cms": [row]}
        with patch.object(vod, "check", side_effect=self.success):
            vod.update(base, pool, grants_for(row))
        self.assertEqual(base["fail"], {"s1": 2})
        self.assertEqual(base["sites"], [site(1), {**site(2), "id": "site"}])
        self.assertEqual(set(base), {"version", "help", "sites", "fail", "checked"})

    def test_active_api_success_stream_failure_three_rounds_and_revive(self):
        base, pool = doc([site(0), site(1)]), {}
        args = argparse_ns(self.path)
        with patch.object(vod, "check", side_effect=self.failure):
            for n in range(1, 4):
                events, results = vod.update(base, pool, grants_for(site(1)))
                self.assertEqual(len(events), int(n == 3))
                vod.persist(args, base, pool, "cms", events, results)
        self.assertEqual(base["sites"], [site(0)])
        self.assertEqual(d.read(self.nursery)["cms"][0]["why"], "segment:cors")
        with patch.object(vod, "check", side_effect=self.success):
            events, results = vod.update(base, pool, grants_for(site(1)))
            vod.persist(args, base, pool, "cms", events, results)
        self.assertEqual(d.read(self.nursery)["cms"], [])
        self.assertEqual(base["sites"], [site(0), site(1)])

    def test_live_replaces_failed_only_and_keeps_page(self):
        first, second = channel(1), channel(2, "CCTV 9")
        official = {"name": "CGTN", "group": "news", "page": "https://official.example"}
        other = channel(3, "CGTN")
        for failed in (False, True):
            base = {"channels": [first, official], "fail": {"CCTV-9": 5}}
            pool = {"live": [second, other]}
            routes = {r["url"]: (200, STAR, HLS) for r in (first, second, other)}
            routes[MEDIA + "/seg.ts"] = (206, CORS, b"sample")
            if failed:
                routes[first["url"]] = (200, {}, HLS)
            live.update(base, pool, grants_for(first, second, other), transport=Wire(routes))
            self.assertEqual(base["channels"], [{**first, "url": (second if failed else first)["url"]},
                                                official])
            self.assertEqual(base["fail"], {})

    def test_live_duplicate_active_and_limit(self):
        a, b, c = channel(0, "CCTV纪录"), channel(1, "CCTV 记录"), channel(2, "CCTV 3")
        base, pool = {"channels": [a, b]}, {"live": [c]}
        with patch.object(live, "probe", side_effect=self.success), patch.object(live, "MAX_TOTAL", 1):
            live.update(base, pool, grants_for(a, b, c))
        self.assertEqual(base["channels"], [a])
        self.assertIn(b, pool["live"])
        self.assertEqual(pool["registry"][d.key("live", c["url"])]["status"], "wait_capacity")

    def test_live_failed_candidate_not_counted_seven_days(self):
        a, b = channel(0), channel(1)
        base, pool = {"channels": [a], "fail": {"CCTV-9": 5}}, {"live": [b]}
        with patch.object(live, "probe", side_effect=self.failure):
            for _ in range(2):
                live.update(base, pool, grants_for(a, b))
                self.assertEqual(base["fail"], {"CCTV-9": 6})
            with patch.object(d, "now", return_value="2099-01-01T00:00:00+00:00"):
                events, _ = live.update(base, pool, grants_for(a, b))
        self.assertEqual(events, [("bury", a, "segment:cors")])
        self.assertFalse(base["channels"])

    def test_builtin_digest_requires_matching_reviewed_endpoint(self):
        token = d.key("cms", API)
        with patch.object(vod, "HONGNIU", token), \
                patch.object(vod, "CANDIDATES", [("example", "demo", token)]), \
                patch.object(d, "APPROVED", [GRANT]), \
                patch.object(vod, "check", side_effect=self.success):
            base, pool = doc([]), {}
            vod.update(base, pool, {})
            self.assertEqual(base["sites"], [])
            self.assertNotIn(API, json.dumps(pool))
            vod.update(base, pool, d.permissions(), builtin=False)
            self.assertEqual(base["sites"], [])
            vod.update(base, pool, d.permissions())
            self.assertEqual(base["sites"][0]["api"], API)

    def test_approved_precheck_does_not_drop_failed_or_promote(self):
        pool = {"cms": [{"api": API}], "live": [channel(0)]}
        w = Wire({API + "/api.php/provide/vod/?ac=detail&pg=1": (200, {}, b'{"list":[]}'),
                  channel(0)["url"]: (200, {}, HLS)})
        d.discover(pool, {}, {}, [], grants_for({"api": API}, channel(0)), transport=w)
        self.assertEqual(len(pool["cms"]), 1)
        self.assertEqual(len(pool["live"]), 1)
        self.assertEqual(pool["registry"][d.key("cms", API)]["precheck"], "ok")
        self.assertEqual(pool["registry"][d.key("live", channel(0)["url"])]["precheck"], "cors")
        self.assertFalse(any(rec["last_passed"] for rec in pool["registry"].values()))

    def test_unreviewed_inert_and_dry_no_writes(self):
        args = argparse_ns(self.path)
        livefile = str(self.path / "live.json")
        d.save(args.file, doc([site(0)]))
        d.save(livefile, {"channels": [channel(1)]})
        d.save(args.pool, {"cms": [site(1)], "live": [channel(2)]})
        d.save(self.nursery, {"cms": [site(3)], "live": [channel(3)]})
        before = {f: f.read_bytes() for f in self.path.iterdir()}
        with patch.object(d, "UPSTREAMS", []), patch.object(d, "fetch") as fetch:
            d.main(["--out", args.pool, "--sources", args.file, "--live", livefile, "--dry"])
            vod.main(["--file", args.file, "--pool", args.pool, "--candidates", "--dry"])
            live.main(["--file", livefile, "--pool", args.pool, "--dry"])
            fetch.assert_not_called()
        with patch.object(vod, "check", side_effect=self.failure), \
                patch.object(d, "permissions", return_value=grants_for(site(0), site(1), site(3))):
            vod.main(["--file", args.file, "--pool", args.pool, "--dry", "--no-candidates"])
        self.assertEqual(before, {f: f.read_bytes() for f in self.path.iterdir()})

    def test_cli_sequence_approved_fixture_only(self):
        args = argparse_ns(self.path)
        livefile = str(self.path / "live.json")
        d.save(args.file, doc([]))
        d.save(livefile, {"channels": []})
        fixture = {"cms": [{"api": API, "name": "Sample", "id": "sample"}], "live": [channel(0)]}
        d.save(args.pool, fixture)
        with patch.object(d, "UPSTREAMS", []), \
                patch.object(d, "permissions", return_value=grants_for(*fixture["cms"], channel(0))), \
                patch.object(vod, "check", side_effect=self.success), \
                patch.object(live, "probe", side_effect=self.success):
            d.main(["--out", args.pool, "--sources", args.file, "--live", livefile, "--no-pre"])
            vod.main(["--file", args.file, "--pool", args.pool])
            live.main(["--file", livefile, "--pool", args.pool])
        self.assertEqual(d.read(args.file)["sites"], [{**fixture["cms"][0], "on": True}])
        self.assertEqual(d.read(livefile)["channels"], [channel(0)])
        registry = d.read(args.pool)["registry"]
        self.assertEqual(sum(r["status"] == "passed" for r in registry.values()), 2)
        self.assertEqual(registry[vod.HONGNIU]["status"], "unreviewed")


def argparse_ns(folder):
    from argparse import Namespace
    return Namespace(file=str(folder / "sources.json"), pool=str(folder / "candidates.json"), dry=False)


if __name__ == "__main__":
    unittest.main()
