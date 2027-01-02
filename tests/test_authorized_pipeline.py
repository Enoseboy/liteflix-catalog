import copy
import json
import pathlib
import tempfile
import unittest
from datetime import datetime, timezone, timedelta
from unittest.mock import patch
from types import SimpleNamespace
import sys
import subprocess
import shutil
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
import authorized_pipeline as p

AT = datetime(2027,1,2,tzinfo=timezone.utc)
URL = "https://licensed.example/live.m3u8"
ORIGIN = {"access-control-allow-origin": p.ORIGIN}
OK = {"state":"passed","reason":"bounded_decode"}
BAD = {"state":"failed","reason":"invalid_manifest"}

def item(kind="live", url=URL):
    return p.candidate(kind, {"name":"same", "url":url,"api":url})

class Tests(unittest.TestCase):
    def test_exact_identity(self):
        a = p.identity("live", URL)
        self.assertNotEqual(a, p.identity("live", URL+"2"))
        self.assertEqual(p.normalize("https://www.example.org/api.php/provide/vod/","cms"),"https://www.example.org")
    def test_private_or_token_inputs(self):
        for u in ("https://user:secret@example.org", "https://a.example/x?token=x","file:///etc/passwd"):
            with self.assertRaises(ValueError): p.normalize(u,"live")
    def test_tvbox_comments_and_selective_parser(self):
        data = '{"sites":[{"type":1,"name":"a","api":"https://a.example/api.php/provide/vod/"},//comment\n{"type":3,"api":"csp_x"}],"urls":[{"url":"https://unapproved.example"}],}'
        results = list(p.parse_feed(data,"tvbox"))
        self.assertEqual(len(results),1)
        self.assertEqual(results[0][1]["api"],"https://a.example/api.php/provide/vod/")
    def test_m3u(self):
        self.assertEqual(list(p.parse_feed("#EXTM3U\n#EXTINF:-1,Test\n"+URL,"m3u"))[0][1]["url"],URL)
    def test_unapproved_never_scheduled(self):
        r={}
        k=p.merge(r,item(),"feed",AT.isoformat())
        self.assertEqual(p.schedule(r,{},set(),{"active":1,"new":1,"recovery":1}),[])
        self.assertEqual(p.schedule(r,{k:{}},set(),{"active":1,"new":1,"recovery":1}),[k])
    def test_independent_quotas(self):
        r={}; keys=[]
        for n in range(4):
            keys.append(p.merge(r,item(url=URL+str(n)),"test",AT.isoformat()))
        r[keys[1]]["status"]="quarantine"; r[keys[2]]["last_checked"]=AT.isoformat()
        result=p.schedule(r,dict.fromkeys(keys,{}),{keys[0]},{"active":1,"new":1,"recovery":1})
        self.assertEqual(set(result),{keys[0],keys[1],keys[3]})
    def test_no_immediate_promotion(self):
        e={"passes":0,"fail_streak":0,"status":"pending"}
        p.update(e,OK,AT);p.update(e,OK,AT+timedelta(hours=1))
        self.assertEqual(e["status"],"testing")
        p.update(e,OK,AT+timedelta(hours=13))
        self.assertEqual(e["status"],"active")
    def test_unknown_does_not_quarantine(self):
        e={"passes":2,"fail_streak":0,"status":"active"}
        for n in range(5):
            p.update(e,{"state":"pending","reason":"http_403"},AT+timedelta(days=n))
        self.assertEqual(e["fail_streak"],0)
        self.assertNotEqual(e["status"],"quarantine")
    def test_quarantine_and_recover(self):
        e={"passes":2,"fail_streak":0,"status":"active"}
        for n in range(3):p.update(e,BAD,AT+timedelta(days=n))
        self.assertEqual(e["status"],"quarantine")
        for n in (3,4):p.update(e,OK,AT+timedelta(days=n))
        self.assertEqual(e["status"],"active")
    def test_cors_at_master(self):
        with patch.object(p,"fetch",side_effect=AssertionError):
            r=p.inspect_hls(URL,{"licensed.example"},lambda *a:(URL,{},b"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\na.m3u8"))
        self.assertEqual(r["reason"],"cors_missing")
    def test_no_segments_is_pending(self):
        r=p.inspect_hls(URL,{"licensed.example"},lambda *a:(URL,ORIGIN,b"#EXTM3U"))
        self.assertEqual(r["reason"],"insufficient_segments")
    def test_encrypted_pending_no_key_fetch(self):
        seen=[]
        def get(*a):seen.append(a[0]);return URL,ORIGIN,b'#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\na.ts\nb.ts'
        self.assertEqual(p.inspect_hls(URL,{},get)["state"],"pending")
        self.assertEqual(seen,[URL])
    def test_all_variants_and_decoded_dimensions(self):
        def get(u,*a):
            if u==URL: return u,ORIGIN,b"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\na.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2\nb.m3u8"
            if u.endswith(".m3u8"):return u,ORIGIN,b"#EXTM3U\n1.ts\n2.ts"
            return u,ORIGIN,b"mock"
        r=p.inspect_hls(URL,{},get,lambda b:{"codec_name":"h264","width":3840,"height":2160})
        self.assertEqual(r["state"],"passed")
        self.assertEqual(len(r["decoded"]),2)
    def test_decoder_is_required(self):
        def get(u,*a):return u,ORIGIN,b"#EXTM3U\n1.ts\n2.ts" if u==URL else b"fake"
        self.assertEqual(p.inspect_hls(URL,{},get,lambda b:None)["state"],"pending")
    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg unavailable")
    def test_real_synthetic_ts_decode(self):
        with tempfile.TemporaryDirectory() as d:
            path=pathlib.Path(d)/"sample.ts"
            subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","testsrc2=size=320x180:rate=12","-t","2","-c:v","libx264","-an","-f","mpegts",str(path)],check=True,timeout=20)
            b=path.read_bytes()
            split=(len(b)//376)*188
            result=p.decode_segments([b[:split],b[split:]])
            self.assertIsNotNone(result)
            self.assertEqual((result["width"],result["height"]),(320,180))

    def test_dry_and_rollback(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d)
            src={"version":"x","help":["keep"],"sites":[{"id":"x","name":"x","api":"https://example.org","kind":"other","on":False}]}
            live={"version":"x","channels":[{"name":"only page","group":"g","page":"https://example.org"}]}
            for name,obj in [("sources",src),("live",live),("policy",{"approvals":[],"feeds":[],"quotas":{"active":1,"new":1,"recovery":1}})]:
                p.write(root/name,obj)
            args=SimpleNamespace(sources=root/"sources",live=root/"live",policy=root/"policy",pool=root/"missing",nurture=root/"missing",state=root/"state",offline=True,dry=True)
            with patch.object(p,"fetch",side_effect=AssertionError):p.run(args)
            self.assertFalse((root/"state").exists())
            args.dry=False;p.run(args)
            self.assertEqual(p.read(root/"sources"),src)
            self.assertEqual(p.read(root/"live"),live)
            p.rollback(root/"state")
            self.assertEqual(p.read(root/"state"/"proposal.json")["sources"],src)
            snapshot=p.read(root/"state"/"snapshot.json");snapshot["sources"]={}
            p.write(root/"state"/"snapshot.json",snapshot)
            with self.assertRaises(ValueError):p.rollback(root/"state")
    def test_approval_requires_scope(self):
        with self.assertRaises(ValueError):
            p.approval_map({"approvals":[{"kind":"live","url":URL,"name":"x","approved_by":"owner","rights":"test","evidence_url":"https://example.org/license","expires":"2028-01-01T00:00:00+00:00","media_hosts":["licensed.example"]}]}, AT)
    def test_fetch_blocks_nonapproved_hosts_before_network(self):
        with patch.object(p.socket,"getaddrinfo",side_effect=AssertionError):
            with self.assertRaises(ValueError):p.fetch("https://unapproved.example",{"approved.example"})

if __name__=="__main__":unittest.main()
