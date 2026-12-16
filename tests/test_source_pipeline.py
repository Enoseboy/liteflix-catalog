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
def partial(data, first=0, size=1024, total=None, cors=CORS):
    payload = data[:size]
    last = first + len(payload) - 1
    return 206, {**cors, "Content-Range": "bytes %d-%d/%d" % (first, last, total or (last + 1))}, payload


def encode(data):
    return json.dumps(data, ensure_ascii=False).encode()


def site(i):
    return dict(id="s%d" % i, name="sample", api="https://s%d.example" % i, on=True)


def channel(i, name="CCTV-9"):
    return dict(name=name, group="news", url=MEDIA + "/%d.m3u8" % i)


def reviewed(row):
    return {**row, "reviewed": True}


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
                           transport=wire, no_pre=True)
        self.assertEqual(stats["bad"]["http_429"], 1)
        self.assertEqual(stats["ok"]["parsed"], 3)
        self.assertEqual(stats["ok"]["new_cms"], 2)
        self.assertEqual([s["api"] for s in pool["cms"]], [site(8)["api"], site(0)["api"], site(2)["api"]])
        self.assertEqual(pool["live"], [channel(0)])
        rec = pool["registry"][d.key("cms", site(2)["api"])]
        self.assertEqual(rec["endpoint"], site(2)["api"])
        self.assertEqual(rec["status"], "discovered")
        self.assertEqual(rec["source_repos"], ["ok"])
        old = copy.deepcopy(pool["registry"])
        d.discover(pool, {}, {}, [], transport=wire)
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
        result = d.discover(pool, {}, {}, [("test", META)], transport=wire)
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

    def test_new_safe_links_and_credential_redaction(self):
        pub = MEDIA + "/channel.m3u8"
        secret = pub + "?token=demo-only"
        nested = MEDIA + "/private/example"
        body = ("#EXTM3U\n#EXTINF:0,CCTV 1\n" + pub + "\n#EXTINF:0,CCTV 2\n" + secret
                + "\n#EXTINF:0,CCTV 3\n" + nested)
        pool = {}
        d.discover(pool, {}, {}, [("feed", META)], transport=Wire({META: (200, {}, body.encode())}))
        self.assertEqual([r["url"] for r in pool["live"]], [pub])
        row = pool["registry"][d.key("live", pub)]
        self.assertEqual((row["name"], row["endpoint"], row["source_repos"]), ("CCTV 1", pub, ["feed"]))
        snapshot = d.candidate_snapshot({**pool, "live": [channel(1), {"url": secret}]})
        self.assertNotIn("demo-only", json.dumps(snapshot))
        self.assertNotIn(nested, json.dumps(snapshot))
        self.assertEqual(pool["registry"][d.key("live", secret)]["status"], "redacted")

    def test_public_transport_never_replays_auth_or_private_redirect(self):
        w = Wire({MEDIA: (302, {"Location": "https://public.example/feed?auth_key=private"}, b"")})
        with self.assertRaisesRegex(d.Reject, "access_params"):
            d.fetch(MEDIA, allowed=None, transport=w)
        self.assertEqual(len(w.calls), 1)
        for url in (MEDIA + "/feed?_upt=opaque", MEDIA + "/feed?Signature=abc",
                    MEDIA + "/feed?%74oken=t", MEDIA + "/license/request"):
            with self.assertRaisesRegex(d.Reject, "access_params"):
                d.fetch(url, allowed=None, transport=w)
        self.assertEqual(len(w.calls), 1)


class Playback(unittest.TestCase):
    def setUp(self):
        self.routes = {
            MEDIA: (302, {**CORS, "Location": "/a/main"}, b""),
            MEDIA + "/a/main": (200, STAR, MASTER),
            MEDIA + "/a/kid.m3u8": (302, {**STAR, "Location": "/b/v.m3u8"}, b""),
            MEDIA + "/b/v.m3u8": (200, CORS, HLS.replace(b"#EXTINF", (
                b'#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXT-X-MAP:URI="init"\n#EXTINF'))),
            MEDIA + "/b/key": (200, CORS, b"k" * 16),
            MEDIA + "/b/init": partial(b"header", cors=STAR),
            MEDIA + "/b/seg.ts": partial(b"segment" * 3000, total=21000, cors=STAR),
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
                                        ("/b/init", 200, b"", "map:range_unproven"),
                                        ("/b/seg.ts", 200, b"", "segment:range_unproven"),
                                        ("/b/seg.ts", 200, b"<html>", "segment:range_unproven"),
                                        ("/a/main", 206, MASTER, "manifest:http_206"),
                                        ("/a/main", 200, b"#EXTM3U", "manifest:no_uri"),
                                        ("/a/main", 200, b"bogus", "manifest:format")]:
            w = Wire({**self.routes, MEDIA + part: (code, CORS, data)})
            with self.assertRaisesRegex(d.Reject, cause):
                vod.verify_play(MEDIA, {MEDIA}, w)

    def test_real_content_range_and_binary_required(self):
        opaque_ok = ((71).to_bytes(1) + bytes(187)) * 3
        for response in [(200, CORS, opaque_ok), (206, CORS, opaque_ok),
                         (206, {**CORS, "Content-Range": "bytes 1-564/565"}, opaque_ok),
                         (206, {**CORS, "Content-Range": "bytes 0-1023/2048"}, opaque_ok)]:
            route = {MEDIA: (200, CORS, HLS), MEDIA + "/seg.ts": response}
            with self.assertRaisesRegex(d.Reject, "segment:range_unproven"):
                vod.verify_play(MEDIA, {MEDIA}, Wire(route))
        route = {MEDIA: (200, CORS, HLS), MEDIA + "/seg.ts": partial(b"tampered payload")}
        with self.assertRaisesRegex(d.Reject, "segment:media_prefix"):
            vod.verify_play(MEDIA, {MEDIA}, Wire(route))
        route[MEDIA + "/seg.ts"] = partial(opaque_ok)
        vod.verify_play(MEDIA, {MEDIA}, Wire(route))

    def test_variant_default_audio_is_checked_separately(self):
        audio = b'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="default",DEFAULT=YES,URI="audio.m3u8"\n'
        master = MASTER.replace(b"#EXT-X-STREAM-INF:BANDWIDTH=4000\n",
                                audio + b'#EXT-X-STREAM-INF:BANDWIDTH=4000,AUDIO="a"\n')
        video = partial((bytes([71]) + bytes(187)) * 3)
        audio_fragment = b'\x00\x00\x00\x18styp'
        route = {MEDIA: (200, STAR, master), MEDIA + "/kid.m3u8": (200, STAR, HLS),
                 MEDIA + "/seg.ts": video,
                 MEDIA + "/audio.m3u8": (200, CORS, HLS.replace(b"seg.ts", b"audio.m4s")),
                 MEDIA + "/audio.m4s": partial(audio_fragment, cors={})}
        with self.assertRaisesRegex(d.Reject, "audio_segment:cors"):
            vod.verify_play(MEDIA, {MEDIA}, Wire(route))
        route[MEDIA + "/audio.m4s"] = partial(audio_fragment)
        vod.verify_play(MEDIA, {MEDIA}, Wire(route))

    def test_sample_respects_explicit_hls_byte_ranges(self):
        playlist = HLS.replace(b"seg.ts", b"#EXT-X-BYTERANGE:564@100\nseg.ts")
        wire = Wire({MEDIA: (200, STAR, playlist), MEDIA + "/seg.ts": partial(
            (bytes([71]) + bytes(187)) * 3, first=100, size=564, total=10000)})
        vod.verify_play(MEDIA, {MEDIA}, wire)
        self.assertEqual(wire.calls[-1][1]["Range"], "bytes=100-663")

    def test_loop_depth_and_media_origin(self):
        for uri in (b"/", b"https://unknown.example/m.m3u8", b"http://media.example/m.m3u8"):
            w = Wire({MEDIA + "/": (200, STAR, MASTER.replace(b"kid.m3u8", uri))})
            with self.assertRaises(d.Reject):
                vod.verify_play(MEDIA + "/", {MEDIA}, w)
            self.assertEqual(len(w.calls), 1)
        w = Wire({MEDIA + "/" + str(i): (200, STAR, MASTER.replace(b"kid.m3u8", str(i + 1).encode()))
                  for i in range(2)})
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
                  MEDIA + "/seg.ts": partial((bytes([71]) + bytes(187)) * 3)})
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
        env = patch.dict(os.environ, {"NURTURE_PATH": str(self.nursery)})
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
        pool = {"cms": [reviewed(r) for r in cold]}
        base = doc(active)
        selected = set()
        with patch.object(vod, "check", side_effect=self.success):
            for _ in range(3):
                _, results = vod.update(base, pool, builtin=False, batch=1)
                self.assertEqual(len(results), 13)
                selected.update(k for k, (_, source, _) in results.items() if source == "pool")
        self.assertEqual(len(selected), 3)
        self.assertTrue(all(pool["registry"][k]["status"] == "wait_capacity" for k in selected))
        self.assertEqual(base, doc(active))
        self.assertEqual(pool["cms"], [reviewed(r) for r in cold])

    def test_legacy_active_and_safe_candidate_id(self):
        row = {**site(2), "id": "坏 @Site", "extra": "omit", "api": site(2)["api"] + "/provide/vod"}
        base = doc([site(1)])
        base["fail"]["s1"] = 2
        pool = {"cms": [reviewed(row)]}
        with patch.object(vod, "check", side_effect=self.success):
            vod.update(base, pool, builtin=False)
        self.assertEqual(base["fail"], {})
        self.assertEqual(base["sites"], [site(1), {**site(2), "id": "site"}])
        self.assertEqual(set(base), {"version", "help", "sites", "fail", "checked"})

    def test_active_api_success_stream_failure_three_rounds_and_revive(self):
        base, pool = doc([site(0), site(1)]), {}
        args = argparse_ns(self.path)
        probe = lambda row, *_: self.failure() if row["id"] == "s1" else self.success()
        with patch.object(vod, "check", side_effect=probe):
            for n in range(1, 4):
                events, results = vod.update(base, pool, builtin=False)
                self.assertEqual(len(events), int(n == 3))
                vod.persist(args, base, pool, "cms", events, results)
        self.assertEqual(base["sites"], [site(0)])
        self.assertEqual(d.read(self.nursery)["cms"][0]["why"], "segment:cors")
        with patch.object(vod, "check", side_effect=self.success):
            events, results = vod.update(base, pool, builtin=False)
            vod.persist(args, base, pool, "cms", events, results)
        self.assertEqual(d.read(self.nursery)["cms"], [])
        self.assertEqual(base["sites"], [site(0), site(1)])

    def test_live_replaces_failed_only_and_keeps_page(self):
        first, second = channel(1), channel(2, "CCTV 9")
        official = {"name": "CGTN", "group": "news", "page": "https://official.example"}
        other = channel(3, "CGTN")
        for failed in (False, True):
            base = {"channels": [first, official], "fail": {"CCTV-9": 5}}
            pool = {"live": [reviewed(second), reviewed(other)]}
            routes = {r["url"]: (200, STAR, HLS) for r in (first, second, other)}
            routes[MEDIA + "/seg.ts"] = partial((bytes([71]) + bytes(187)) * 3)
            if failed:
                routes[first["url"]] = (200, {}, HLS)
            live.update(base, pool, transport=Wire(routes))
            self.assertEqual(base["channels"], [{**first, "url": (second if failed else first)["url"]},
                                                official])
            self.assertEqual(base["fail"], {})

    def test_live_duplicate_active_and_limit(self):
        a, b, c = channel(0, "CCTV纪录"), channel(1, "CCTV 记录"), channel(2, "CCTV 3")
        base, pool = {"channels": [a, b]}, {"live": [reviewed(c)]}
        with patch.object(live, "probe", side_effect=self.success), patch.object(live, "MAX_TOTAL", 1):
            live.update(base, pool)
        self.assertEqual(base["channels"], [a])
        self.assertIn(reviewed(b), pool["live"])
        self.assertEqual(pool["registry"][d.key("live", c["url"])]["status"], "wait_capacity")

    def test_live_failed_candidate_not_counted_seven_days(self):
        a, b = channel(0), channel(1)
        base, pool = {"channels": [a], "fail": {"CCTV-9": 5}}, {"live": [reviewed(b)]}
        with patch.object(live, "probe", side_effect=self.failure):
            for _ in range(2):
                live.update(base, pool)
                self.assertEqual(base["fail"], {"CCTV-9": 6})
            with patch.object(d, "now", return_value="2099-01-01T00:00:00+00:00"):
                events, _ = live.update(base, pool)
        self.assertEqual(events, [("bury", a, "segment:cors")])
        self.assertFalse(base["channels"])

    def test_builtin_hongniu_modu_need_manual_gate_to_measure_additions(self):
        ids = {sid: api for sid, _, api in vod.CANDIDATES}
        self.assertEqual(ids["hnzy"], "https://www.hongniuzy2.com")
        self.assertEqual(ids["mdzy"], "https://www.mdzyapi.com")
        duplicate = {**site(1), "api": ids["mdzy"]}
        active = {**site(2), "api": ids["mdzy"] + "/"}
        pool = {"cms": [duplicate, site(3)]}
        with patch.object(vod, "check", side_effect=self.success) as probe:
            doc1 = doc([active])
            _, results = vod.update(doc1, pool)
        self.assertEqual(probe.call_count, 1)
        self.assertEqual(len(results), 1)
        self.assertEqual(doc1["sites"], [active])
        self.assertEqual(pool["registry"][d.key("cms", ids["hnzy"])]["review"], "pending")
        self.assertIsNone(pool["registry"][d.key("cms", ids["hnzy"])]["last_checked"])
        self.assertEqual(pool["registry"][d.key("cms", ids["mdzy"])]["review"], "retained")
        self.assertTrue(any(row["api"] == ids["hnzy"] for row in d.candidate_snapshot(pool)["cms"]))
        self.assertEqual(pool["registry"][d.key("cms", site(3)["api"])]["review"], "pending")

    def test_approved_precheck_does_not_drop_failed_or_promote(self):
        pool = {"cms": [reviewed({"api": API})], "live": [reviewed(channel(0))]}
        w = Wire({API + "/api.php/provide/vod/?ac=detail&pg=1": (200, {}, b'{"list":[]}'),
                  channel(0)["url"]: (200, {}, HLS)})
        d.discover(pool, {}, {}, [], transport=w)
        self.assertEqual(len(pool["cms"]), 1)
        self.assertEqual(len(pool["live"]), 1)
        self.assertEqual(pool["registry"][d.key("cms", API)]["precheck"], "ok")
        self.assertEqual(pool["registry"][d.key("live", channel(0)["url"])]["precheck"], "cors")
        self.assertFalse(any(rec["last_passed"] for rec in pool["registry"].values()))

    def test_restriction_not_false_failure_or_exported(self):
        signed = {**channel(0), "url": MEDIA + "/0.m3u8?_upt=demo"}
        site1 = channel(1, "CCTV-10")
        base = {"channels": [signed, site1], "fail": {"CCTV-9": 6, "CCTV-10": 6}}
        with patch.object(live, "probe", return_value={**self.failure(), "why": "manifest:http_403"}) as probed:
            events, results = live.update(base, {})
        self.assertEqual(probed.call_count, 1)
        self.assertEqual(events, [])
        self.assertTrue(results[d.key("live", site1["url"])][2]["inconclusive"])
        self.assertEqual(base["fail"], {"CCTV-9": 6, "CCTV-10": 6})

    def test_one_range_inconclusive_does_not_count_as_source_failure(self):
        first = channel(1)
        base = {"channels": [first], "fail": {"CCTV-9": 6}}
        route = {first["url"]: (200, STAR, HLS), MEDIA + "/seg.ts": (200, CORS, b"plain old server")}
        events, results = live.update(base, {}, transport=Wire(route))
        self.assertEqual(events, [])
        self.assertEqual(base["fail"], {"CCTV-9": 6})
        self.assertTrue(next(iter(results.values()))[2]["inconclusive"])

    def test_snapshot_discards_unapproved_private_metadata_fields(self):
        row = {"id": "demo", "name": "https://private.example/?token=excluded",
               "api": API, "secret": "do-not-copy", "reviewed": False}
        report = d.candidate_snapshot({"cms": [row]})
        self.assertEqual(report["cms"], [{"id": "demo", "name": "待审核", "api": API}])
        self.assertNotIn("do-not-copy", json.dumps(report))

    def test_unreviewed_inert_and_dry_no_writes(self):
        args = argparse_ns(self.path)
        livefile = str(self.path / "live.json")
        d.save(args.file, doc([site(0)]))
        d.save(livefile, {"channels": [channel(1)]})
        d.save(args.pool, {"cms": [site(1)], "live": [channel(2)]})
        d.save(self.nursery, {"cms": [site(4)], "live": [channel(3)]})
        before = {f: f.read_bytes() for f in self.path.iterdir()}
        with patch.object(d, "UPSTREAMS", []), patch.object(d, "fetch") as fetch, \
                patch.object(vod, "check", side_effect=self.failure) as vodcheck, \
                patch.object(live, "probe", side_effect=self.failure) as livecheck:
            d.main(["--out", args.pool, "--sources", args.file, "--live", livefile, "--dry"])
            vod.main(["--file", args.file, "--pool", args.pool, "--no-candidates", "--dry"])
            live.main(["--file", livefile, "--pool", args.pool, "--dry"])
            fetch.assert_not_called()
            self.assertEqual(vodcheck.call_count, 2)
            self.assertEqual(livecheck.call_count, 2)
        self.assertEqual(before, {f: f.read_bytes() for f in self.path.iterdir()})

    def test_cli_sequence_approved_fixture_only(self):
        args = argparse_ns(self.path)
        livefile = str(self.path / "live.json")
        d.save(args.file, doc([]))
        d.save(livefile, {"channels": []})
        fixture = {"cms": [{"api": API, "name": "Sample", "id": "sample"}], "live": [channel(0)]}
        d.save(args.pool, {k: [reviewed(row) for row in v] for k, v in fixture.items()})
        with patch.object(d, "UPSTREAMS", []), \
                patch.object(vod, "CANDIDATES", []), \
                patch.object(vod, "check", side_effect=self.success), \
                patch.object(live, "probe", side_effect=self.success):
            d.main(["--out", args.pool, "--sources", args.file, "--live", livefile, "--no-pre"])
            vod.main(["--file", args.file, "--pool", args.pool])
            live.main(["--file", livefile, "--pool", args.pool])
        self.assertEqual(d.read(args.file)["sites"], [{**fixture["cms"][0], "on": True}])
        self.assertEqual(d.read(livefile)["channels"], [channel(0)])
        registry = d.read(args.pool)["registry"]
        self.assertEqual(sum(r["status"] == "passed" for r in registry.values()), 2)
        self.assertEqual(registry[d.key("cms", API)]["review"], "reviewed")


def argparse_ns(folder):
    from argparse import Namespace
    return Namespace(file=str(folder / "sources.json"), pool=str(folder / "candidates.json"), dry=False)


if __name__ == "__main__":
    unittest.main()
