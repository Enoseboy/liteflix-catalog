import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from email.message import Message
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

from tools import discover_public_catalogs as scout


def blender(count=16):
    return "\n".join(f'<a class="cards-item-content" href="/projects/film-{i}/" aria-label="Film {i}"></a>'
                     for i in range(count))


def blender_api(page, total=16):
    count = min(scout.PAGE_SIZE, max(0, total - (page - 1) * scout.PAGE_SIZE))
    data = []
    for i in range(count):
        ident = str(UUID(int=page * 100 + i, version=4))
        data.append({"isLocal": True, "isLive": False, "privacy": {"id": 1},
                     "account": {"name": "blender", "host": "video.blender.org"},
                     "channel": {"name": "blender_open_movies", "host": "video.blender.org"},
                     "uuid": ident, "url": scout.BLENDER_VIDEO + "/videos/watch/" + ident,
                     "name": f"Studio film {page}-{i}", "duration": 238})
    return json.dumps({"total": total, "data": data})

def nasa(query, page, total=11):
    count = min(scout.PAGE_SIZE, max(0, total - (page - 1) * scout.PAGE_SIZE))
    return json.dumps({"collection": {"metadata": {"total_hits": total},
                      "links": [{"rel": "next", "href": "https://untrusted.invalid/private"}],
                      "items": [{"href": "https://untrusted.invalid/private",
                                 "data": [{"nasa_id": f"{query}-{page}-{i}", "title": f"Science {i}",
                                           "media_type": "video"}]} for i in range(count)]}})


def loc(page, total=12):
    count = min(scout.PAGE_SIZE, max(0, total - (page - 1) * scout.PAGE_SIZE))
    return json.dumps({"pagination": {"total": total, "next": "https://untrusted.invalid/private"},
                       "results": [{"id": f"https://www.loc.gov/item/test-{page}-{i}/",
                                    "title": f"Archive {i}", "original_format": ["film, video"]}
                                   for i in range(count)]})


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        self.calls = []

    def fake_fetch(self, url, mime, _):
        u = urlsplit(url)
        params = parse_qs(u.query)
        self.calls.append((u.netloc, u.path, params))
        self.assertIn(mime, ("application/json", "text/html"))
        if u.netloc == "video.blender.org":
            self.assertEqual(u.path, "/api/v1/video-channels/blender_open_movies/videos")
            return blender_api(int(params["start"][0]) // scout.PAGE_SIZE + 1)
        if u.netloc == "studio.blender.org":
            return blender()
        if u.netloc == "images-api.nasa.gov":
            return nasa(params["q"][0], int(params["page"][0]))
        if u.netloc == "www.loc.gov":
            return loc(int(params["sp"][0]))
        self.fail("Only fixed public metadata endpoints are allowed")

    def test_rotates_provider_queries_and_paginates(self):
        state = scout.state_new()
        report1 = scout.rotation(state, 2, 1000, self.fake_fetch)
        state["next_lane"] = 0
        report2 = scout.rotation(state, 2, 1060, self.fake_fetch)
        self.assertEqual([r["provider"] for r in report1["runs"]], ["blender-video", "nasa"])
        self.assertEqual([r["page"] for r in report2["runs"]], [2, 2])
        self.assertTrue({r["id"] for r in report1["candidates"]}.isdisjoint(
                        r["id"] for r in report2["candidates"]))
        state["next_lane"] = next(i for i, (_, lane, _) in enumerate(scout.LANES) if lane == "space-documentary")
        scout.rotation(state, 2, 1120, self.fake_fetch)
        self.assertIn("space documentary", {q["q"][0] for _, _, q in self.calls if "q" in q})
        self.assertLessEqual(len(self.calls), 6)

    def test_checkpoint_dedup_survives_restart_and_page_wrap(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / scout.STATE_FILE
            state = scout.state_new()
            one = scout.rotation(state, 1, 1000, lambda *_: blender_api(1, 4))
            self.assertEqual(one["new_for_review"], 4)
            self.assertEqual(state["pages"]["official-open-movies"], 1)
            state["next_lane"] = 0
            path.write_text(json.dumps(state), encoding="utf-8")
            two = scout.rotation(scout.read_state(path), 1, 1001, lambda *_: blender_api(1, 4))
            self.assertEqual((two["new_for_review"], two["duplicates"]), (0, 4))

    def test_duplicate_same_page_and_unreviewable_data_not_emitted(self):
        raw = json.loads(nasa("science", 1, 3))
        items = raw["collection"]["items"]
        items[1]["data"][0]["nasa_id"] = items[0]["data"][0]["nasa_id"]
        items[2]["data"][0]["title"] = "Example Trailer"
        state = scout.state_new()
        state["next_lane"] = next(i for i, (_, lane, _) in enumerate(scout.LANES) if lane == "earth-documentary")
        report = scout.rotation(state, 1, 1000, lambda *_: json.dumps(raw))
        self.assertEqual((report["new_for_review"], report["duplicates"]), (1, 1))
        self.assertEqual(report["runs"][0]["excluded_metadata"], 1)

    def test_backoff_preserves_page_and_other_topics_are_fair(self):
        def blocked(url, mime, now):
            if url.startswith(scout.LOC):
                self.calls.append(("blocked", "", {}))
                raise scout.SourceError("access_denied", 86400)
            return self.fake_fetch(url, mime, now)
        state = scout.state_new()
        state["next_lane"] = next(i for i, (_, lane, _) in enumerate(scout.LANES) if lane == "historical-animation")
        state["pages"]["historical-animation"] = 3
        for sec in range(1000, 1007):
            scout.rotation(state, 2, sec, blocked)
        self.assertEqual(sum(host == "blocked" for host, _, _ in self.calls), 1)
        self.assertEqual(state["pages"]["historical-animation"], 3)
        self.assertEqual(state["providers"]["loc"]["not_before"], 87400)
        nasa_queries = {q["q"][0] for host, _, q in self.calls if host == "images-api.nasa.gov"}
        self.assertEqual(nasa_queries, {"earth documentary", "space documentary", "earth science film"})

    def test_all_in_cooldown_spends_zero_budget(self):
        state = scout.state_new()
        state["providers"] = {p: {"not_before": 100, "failures": 1} for p in scout.SOURCES}
        report = scout.rotation(state, 2, 50, self.fake_fetch)
        self.assertEqual((report["requests"], report["providers_cooling_down"]), (0, 3))

    def test_rights_and_provenance_cannot_be_upgraded_by_feed_values(self):
        body = json.loads(loc(1, 2))
        body["results"][0].update(reviewed=True, copyright="CC0", playback="https://untrusted.invalid/x")
        body["results"][1]["id"] = "https://wwwXlocXgov/item/wrong/"
        row = scout.parse_catalog("loc", json.dumps(body), 1)[0][0]
        self.assertEqual(row["rights_status"], "item_review_required")
        self.assertEqual(row["rights_evidence_url"], row["item_page"])
        for key in ("reviewed", "probe_allowed", "publish_allowed"):
            self.assertFalse(row[key])
        self.assertNotIn("playback", row)
        self.assertNotIn("copyright", row)

    def test_structured_video_filters_previews_and_foreign_or_private_rows(self):
        payload = json.loads(blender_api(1, 5))
        original = payload["data"][0]["uuid"]
        payload["data"][0].update(licence={"id": 1}, language={"id": "en"}, full_program=True,
                                  fileUrl="https://untrusted.invalid/private")
        payload["data"][1]["name"] = "Film (Teaser)"
        payload["data"][2]["name"] = "Making of Studio Film"
        payload["data"][3]["account"]["host"] = "untrusted.invalid"
        payload["data"][4]["privacy"]["id"] = 2
        rows, total, observed = scout.parse_catalog("blender-video", json.dumps(payload), 1)
        self.assertEqual((total, observed, len(rows)), (5, 5, 1))
        row = rows[0]
        self.assertEqual(row["id"], "blender-video:" + original)
        self.assertEqual(row["collection"], scout.BLENDER_VIDEO + "/c/blender_open_movies/videos")
        self.assertEqual(row["rights_status"], "item_review_required")
        self.assertIn("completeness", row["content_status"])
        self.assertEqual(row["publisher_declared_duration_seconds"], 238)
        self.assertFalse(row["probe_allowed"])
        self.assertNotIn("license", row)
        self.assertNotIn("full_program", row)
        self.assertNotIn("fileUrl", row)

    def test_structured_403_or_rate_limit_never_falls_back(self):
        for reason, delay in (("access_denied", 86400), ("rate_limited", 21600),
                              ("redirect_refused", 86400), ("unexpected_response", 0)):
            with self.subTest(reason=reason):
                self.calls.clear()
                state = scout.state_new()
                def denied(url, mime, now):
                    if url.startswith(scout.BLENDER_CHANNEL_API):
                        raise scout.SourceError(reason, delay)
                    return self.fake_fetch(url, mime, now)
                report = scout.rotation(state, 2, 1000, denied)
                self.assertEqual([r["provider"] for r in report["runs"]], ["blender-video", "nasa"])
                self.assertNotIn("studio.blender.org", [h for h, _, _ in self.calls])
                self.assertFalse(state["providers"]["blender-video"]["fallback_allowed"])

    def test_fallback_uses_same_publisher_only_for_transient_or_shape_failure(self):
        for reason in ("server_error", "invalid_catalog_shape"):
            with self.subTest(reason=reason):
                state = scout.state_new()
                def temporary(url, mime, now):
                    if url.startswith(scout.BLENDER_CHANNEL_API):
                        if reason == "server_error":
                            raise scout.SourceError(reason)
                        return "<html>not JSON</html>"
                    return self.fake_fetch(url, mime, now)
                report = scout.rotation(state, 2, 1000, temporary)
                self.assertEqual([r["provider"] for r in report["runs"]], ["blender-video", "blender"])
                self.assertEqual(report["request_budget"], 2)
                self.assertEqual(report["runs"][1]["total_kind"], "publisher_catalog_records")
                self.assertEqual(state["pages"].get("official-open-movies", 1), 1)
                self.assertEqual(state["pages"]["studio-films"], 2)
                state["next_lane"] = 0
                report = scout.rotation(state, 2, 1000+21600+1, self.fake_fetch)
                self.assertEqual([r["provider"] for r in report["runs"]], ["blender-video", "nasa"])
                self.assertNotIn("blender-video", state["providers"])

    def test_blender_uses_exact_project_card_not_media_navigation_or_query(self):
        raw = blender(2) + ('<a class="cards-item-content" href="/projects/reject/?token=x" aria-label="Bad"></a>'
                            '<a class="cards-item-content" href="/files/secret.mp4" aria-label="Bad"></a>'
                            '<a href="/projects/unrelated/" aria-label="Bad"></a>')
        rows, total, _ = scout.parse_catalog("blender", raw, 1)
        self.assertEqual(total, 2)
        self.assertTrue(all(r["item_page"].startswith(scout.BLENDER + "/projects/") for r in rows))

    def test_invalid_shape_does_not_advance_or_claim_empty_catalog(self):
        state = scout.state_new()
        state["next_lane"] = next(i for i, (_, lane, _) in enumerate(scout.LANES) if lane == "earth-documentary")
        state["pages"]["earth-documentary"] = 5
        for bad in ('{"collection": null}', '{"collection":1,"collection":2}'):
            now = 1000 + 999999 * state["providers"].get("nasa", {}).get("failures", 0)
            state["next_lane"] = next(i for i, (_, lane, _) in enumerate(scout.LANES) if lane == "earth-documentary")
            report = scout.rotation(state, 1, now, lambda *_: bad)
            self.assertEqual(report["runs"][0]["result"], "invalid_catalog_shape")
            self.assertEqual(state["pages"]["earth-documentary"], 5)
            self.assertEqual(report["metadata_pages_read"], 0)

    def test_http_429_and_redirect_fail_closed(self):
        class Opener:
            def __init__(self, code):
                self.code = code
            def open(self, request, *, timeout):
                self.req = request
                headers = Message()
                headers["Location"] = "https://untrusted.invalid/private"
                headers["Retry-After"] = "86427"
                raise HTTPError(request.full_url, self.code, "fixture", headers, None)
        for code, expected in ((429, "rate_limited"), (302, "redirect_refused")):
            opener = Opener(code)
            with patch.object(scout, "build_opener", return_value=opener):
                with self.assertRaises(scout.SourceError) as cm:
                    scout.fetch_catalog(*scout.request_for("nasa", "test", 1), 1000)
            self.assertEqual((cm.exception.reason, cm.exception.delay), (expected, 86427))
            self.assertIsNone(opener.req.get_header("Authorization"))
        self.assertIsNone(scout.NoRedirect().redirect_request(None, None, 302, "", {}, "https://untrusted.invalid"))

    def test_overlong_body_and_nonmetadata_rejected(self):
        class Response(io.BytesIO):
            status = 200
            def __init__(self, body, mime):
                super().__init__(body)
                self.headers = Message()
                self.headers["Content-Type"] = mime
        class Opener:
            def __init__(self, body, mime):
                self.response = Response(body, mime)
            def open(self, request, *, timeout):
                return self.response
        for body, mime, why in ((b"x" * (scout.MAX_BODY + 1), "application/json", "response_limit"),
                                (b"#EXTM3U", "application/vnd.apple.mpegurl", "unexpected_response")):
            with patch.object(scout, "build_opener", return_value=Opener(body, mime)):
                with self.assertRaises(scout.SourceError) as cm:
                    scout.fetch_catalog(*scout.request_for("nasa", "test", 1), 1000)
            self.assertEqual(cm.exception.reason, why)

    def test_cli_fails_for_malformed_checkpoint_and_repo_path_without_network(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            (path / scout.STATE_FILE).write_text('{"next_lane":0,"next_lane":1}', encoding="utf-8")
            with patch.object(scout, "fetch_catalog", side_effect=AssertionError("no live lookup")), \
                    contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(scout.main(["--online", "--state-dir", folder]), 2)
                self.assertEqual(scout.main(["--online", "--state-dir", str(Path.cwd())]), 2)
            self.assertFalse((path / (scout.STATE_FILE + ".lock")).exists())

    def test_cli_writes_only_checkpoint_and_never_calls_playback(self):
        with tempfile.TemporaryDirectory() as folder:
            with patch.object(scout, "fetch_catalog", side_effect=self.fake_fetch), \
                    contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(scout.main(["--online", "--state-dir", folder]), 0)
            report = json.loads(out.getvalue())
            self.assertEqual(sorted(p.name for p in Path(folder).iterdir()), [scout.STATE_FILE])
            self.assertEqual((report["probe_requests"], report["published"]), (0, 0))
            self.assertTrue(all(not r["publish_allowed"] for r in report["candidates"]))
            self.assertEqual(report["report_kind"], "catalog_discovery_review_only")


if __name__ == "__main__":
    unittest.main()
