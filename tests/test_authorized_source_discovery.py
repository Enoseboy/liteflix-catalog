import importlib.util
from datetime import datetime,timezone,date
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import json
import copy
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
import authorized_source_discovery as s
import authorized_source_fixture as f
NOW=datetime(2026,12,26,12,tzinfo=timezone.utc)

def state(): return s.fresh(NOW.date())
def fake(*args): return f.fixture_reader(*args)

class ScoutTests(unittest.TestCase):
    def test_oai_title_license_duration(self):
        rows,token,n,deleted=s.parse_oai(f.OAI_PAGE)
        self.assertEqual((len(rows),token,n),(1,"fixture-token-1",1))
        self.assertEqual(rows[0]["duration_s"],1080)
        self.assertEqual(rows[0]["rights_claim"],"http://creativecommons.org/publicdomain/mark/1.0/")
        self.assertFalse(rows[0]["reviewed"])
        self.assertFalse(rows[0]["probe_allowed"])
        self.assertFalse(rows[0]["publish_allowed"])
    def test_oai_malformed_xml_and_entity(self):
        with self.assertRaises(ValueError): s.parse_oai(b'<!DOCTYPE thing [<!ENTITY e "x">]><bad/>')
        with self.assertRaises(ValueError): s.parse_oai(b'<wrong/>')
    def test_oai_token_invalid(self):
        with self.assertRaises(ValueError): s.parse_oai(f.OAI_PAGE.replace(b"fixture-token-1",b"contains space"))
    def test_oai_invalid_id(self):
        with self.assertRaises(ValueError): s.parse_oai(f.OAI_PAGE.replace(b"oai:openimages.eu:999999999900",b"https://evil.invalid/abc"))
    def test_oai_no_records(self):
        self.assertEqual(s.parse_oai(b'<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><error code="noRecordsMatch"/></OAI-PMH>'),([],"",0,[]))
    def test_oai_sorted_dates_and_continuation(self):
        x=state(); _,host,p=s.url_query("open-images-history",x["lanes"]["open-images-history"])
        self.assertEqual(host,"www.openbeelden.nl")
        self.assertIn("from=2013-12-01",p)
        self.assertIn("until=2013-12-07",p);self.assertIn("set=eye",p)
        x["lanes"]["open-images-history"]["token"]="token-1"
        p=s.url_query("open-images-history",x["lanes"]["open-images-history"])[2]
        self.assertIn("resumptionToken=token-1",p);self.assertNotIn("metadataPrefix",p)
    def test_oai_history_date_advancement(self):
        x=state()["lanes"]["open-images-history"]
        s.advance("open-images-history",x,"",0,None,NOW.date())
        self.assertEqual((x["from"],x["until"]),("2013-12-08","2013-12-14"))
    def test_oai_stalled_continuation(self):
        x=state()["lanes"]["open-images-history"];x["token"]="t"
        with self.assertRaises(ValueError):s.advance("open-images-history",x,"t",1,None,NOW.date())
    def test_bounded_rotation_and_cross_lane_dedup(self):
        a,r=s.scout(state(),NOW,fake,4)
        self.assertEqual((r["metadata_requests"],r["cumulative_queued"],r["new_metadata_candidates"]),(4,3,3))
        self.assertEqual(r["updated_metadata_records"],1)
        a,r2=s.scout(a,NOW,fake,4)
        self.assertEqual(r2["new_metadata_candidates"],0)
        self.assertEqual(r2["cumulative_queued"],3)
    def test_publisher_cooldown_shared_across_lanes(self):
        calls=[]
        def reader(provider,host,path):
            calls.append(provider)
            if provider=="open-images":raise s.FetchError("http_429",wait_s=900)
            return fake(provider,host,path)
        a,r=s.scout(state(),NOW,reader,4)
        self.assertEqual(calls.count("open-images"),1)
        self.assertEqual(a["lanes"]["open-images-recent"]["token"],"")
        self.assertEqual(a["cooldown"]["open-images"],int(NOW.timestamp())+900)
        self.assertIn("cooldown",[x["state"] for x in r["results"]])
    def test_cooldown_expires(self):
        x=state();x["cooldown"]["open-images"]=int(NOW.timestamp())-1
        _,r=s.scout(x,NOW,fake,1)
        self.assertEqual(r["results"][0]["state"],"metadata_ok")
    def test_invalid_page_retains_cursor_no_fake_success(self):
        x=state()
        a,r=s.scout(x,NOW,lambda *args:(b"<junk/>",{}),1)
        self.assertEqual(a["lanes"]["open-images-recent"],x["lanes"]["open-images-recent"])
        self.assertEqual(r["metadata_valid_pages"],0)
        self.assertEqual(r["new_metadata_candidates"],0)
    def test_duplicate_page_not_partially_added(self):
        d=f.OAI_PAGE.replace(b"</record>",b"</record>"+f.OAI_PAGE.split(b"<record>",1)[1].split(b"</record>",1)[0].join([b"<record>",b"</record>"]),1)
        _,r=s.scout(state(),NOW,lambda *args:(d,{}),1)
        self.assertEqual(r["cumulative_queued"],0)
    def test_fixture_never_media_or_formal(self):
        _,r=s.scout(state(),NOW,fake,4)
        for field in ("actual_media_requests","actual_media_evidence","actual_full_decode","actual_independent_dual_routes","actual_phone","actual_tv","formal_available"):
            self.assertEqual(r[field],0)
        self.assertFalse(r["publish_allowed"])
    def test_filtered_trailers_and_low_priority(self):
        self.assertIsNone(s.candidate("open-images","12","Some trailer"))
        low=s.candidate("open-images","12","short",None,95)
        long=s.candidate("open-images","13","long programme","https://creativecommons.org/publicdomain/mark/1.0/",1100)
        self.assertGreater(s.rank(long),s.rank(low))
    def test_publisher_url_not_taken_from_catalog(self):
        c=s.candidate("nasa","SYNTHETIC TEST ID","test","https://evil.invalid/allow")
        self.assertIsNone(c["rights_claim"]);self.assertEqual(c["item_page"],"https://images.nasa.gov/details/SYNTHETIC%20TEST%20ID")
        self.assertIsNone(s.candidate("open-images","../evil","test"))
    def test_not_same_title_dedup(self):
        a=s.candidate("open-images","12","same name");b=s.candidate("open-images","13","same name")
        self.assertNotEqual(a["id"],b["id"])
    def test_review_gate_unknown_or_protected_music(self):
        a=s.candidate("open-images","12","Long", "https://creativecommons.org/publicdomain/mark/1.0/",1200)
        good={"item_id":a["id"],"reviewed":True,"scope":"authorized-private-playback","rights":"public-domain","music_status":"verified-no-protected-music","rights_evidence":"PER ITEM PROOF","audio_evidence":"VERSION SPECIFIC PROOF","complete_program":True}
        self.assertTrue(s.review_gate(a,good))
        for change in ({"music_status":"unknown"},{"music_status":"copyrighted"},{"rights":"unknown"},{"item_id":"other"},{"audio_evidence":""},{"complete_program":False},{"reviewed":False}):
            self.assertFalse(s.review_gate(a,{**good,**change}))
        self.assertFalse(a["probe_allowed"])
    def test_independent_operator_identity(self):
        base={"edition_id":"edition","edition_match_verified":True,"operator_evidence":"fixture","technical_pass":True,"width":1920,"height":1080}
        e=[dict(base,operator="A",operator_verified=True,version="x"),dict(base,operator="A",operator_verified=True,version="y"),dict(base,operator="B",operator_verified=False)]
        self.assertEqual(s.independent_service_count(e,"edition"),1)
        self.assertEqual(s.independent_service_count(e+[dict(base,operator="C",operator_verified=True)],"edition"),2)
        self.assertEqual(s.independent_service_count(e+[dict(base,operator="D",operator_verified=True,edition_id="other")],"edition"),1)
    def test_invalid_budget(self):
        with self.assertRaises(ValueError):s.scout(state(),NOW,fake,5)
    def test_cached_injected_url_rejected(self):
        a,r=s.scout(state(),NOW,fake,1);a["queue"][next(iter(a["queue"]))]["item_page"]="https://evil.invalid/"
        with self.assertRaises(ValueError):s.validate_state(a)
    def test_cached_probe_promotion_rejected(self):
        a,r=s.scout(state(),NOW,fake,1);a["queue"][next(iter(a["queue"]))]["probe_allowed"]=True
        with self.assertRaises(ValueError):s.validate_state(a)
    def test_state_roundtrip(self):
        a,r=s.scout(state(),NOW,fake,4)
        self.assertEqual(s.validate_state(s.load_json(json.dumps(a))),a)
    def test_retry_after_bounds(self):
        self.assertEqual(s.retry_after("1",NOW),60)
        self.assertEqual(s.retry_after(None,NOW),86400)
    def test_tls_error_separate(self):
        import ssl
        with patch.object(s.http.client,"HTTPSConnection") as conn:
            conn.return_value.connect.side_effect=ssl.SSLError("fixture")
            with self.assertRaises(s.FetchError) as e:s.fetch_metadata("open-images","www.openbeelden.nl","/feeds/oai/?verb=ListRecords")
            self.assertEqual(e.exception.reason,"tls_error")
    def test_redirect_not_followed(self):
        with patch.object(s.http.client,"HTTPSConnection") as conn:
            rsp=conn.return_value.getresponse.return_value;rsp.status=302
            with self.assertRaises(s.FetchError) as e:s.fetch_metadata("open-images","www.openbeelden.nl","/feeds/oai/?verb=ListRecords")
            self.assertEqual(e.exception.reason,"http_302");rsp.read.assert_not_called()
    def test_video_mime_never_read(self):
        with patch.object(s.http.client,"HTTPSConnection") as conn:
            rsp=conn.return_value.getresponse.return_value;rsp.status=200;rsp.getheader.return_value="video/mp4"
            with self.assertRaises(s.FetchError) as e:s.fetch_metadata("open-images","www.openbeelden.nl","/feeds/oai/?verb=ListRecords")
            self.assertEqual(e.exception.reason,"unexpected_metadata_mime");rsp.read.assert_not_called()
    def test_refuse_untrusted_endpoint(self):
        with patch.object(s.http.client,"HTTPSConnection") as conn:
            with self.assertRaises(ValueError):s.fetch_metadata("open-images","unknown.invalid","/feeds/oai/?a")
            conn.assert_not_called()
    def test_malformed_blender_result(self):
        with self.assertRaises(ValueError):s.parse_json("blender",b'{"data":[],"total":1}',1)
    def test_nasa_entries_do_not_copy_media_url(self):
        body=json.dumps({"collection":{"metadata":{"total_hits":1},"items":[{"href":"https://evil.invalid/video.mp4","data":[{"media_type":"video","nasa_id":"SYNTHETIC","title":"Programme"}]}]}}).encode()
        r= s.parse_json("nasa",body,1)[0][0]
        self.assertNotIn("evil.invalid",json.dumps(r))
    def test_json_duplicate_fields_rejected(self):
        with self.assertRaises(ValueError):s.load_json('{"a":1,"a":2}')
    def test_oai_deleted_from_active_queue(self):
        a,r=s.scout(state(),NOW,fake,1)
        a["cursor"]=0
        a,r=s.scout(a,NOW,fake,1)
        self.assertEqual(r["cumulative_queued"],1)
        self.assertEqual(r["active_review_queue"],0)
        self.assertEqual(r["withdrawn_this_run"],1)
        self.assertEqual(r["review_priority"],[])
    def test_microclip_not_queued(self):
        self.assertIsNone(s.candidate("open-images","12","unknown 40 second piece",None,40))
    def test_restrictive_claim_not_boosted_by_license(self):
        x=s.candidate("open-images","12","film","https://creativecommons.org/licenses/by-nc-nd/3.0/nl/",1500)
        y=s.candidate("open-images","13","film","https://creativecommons.org/publicdomain/mark/1.0/",1500)
        self.assertGreater(s.rank(y),s.rank(x))
    def test_archive_timeout_shrinks_window_without_skipping_and_cools(self):
        x=state();x["cursor"]=3
        def reader(*args):raise s.FetchError("total_metadata_timeout",wait_s=3600)
        a,r=s.scout(x,NOW,reader,1)
        self.assertEqual(a["lanes"]["open-images-history"]["from"],"2013-12-01")
        self.assertEqual(a["lanes"]["open-images-history"]["until"],"2013-12-04")
        self.assertEqual(a["cooldown"]["open-images"],int(NOW.timestamp())+3600)
        self.assertEqual(r["metadata_valid_pages"],0)
if __name__=="__main__": unittest.main()
