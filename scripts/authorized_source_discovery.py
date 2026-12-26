"""Publisher-metadata scout only. No media fetch, activation, or production writes."""
import argparse
import copy
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import http.client
import json
from pathlib import Path
import re
import ssl
import time
from urllib.parse import urlencode, quote
import xml.etree.ElementTree as ET

LIMIT = 4
PAGE_SIZE = 5
MAX_RESPONSE = 768 * 1024
MAX_STATE = 6 * 1024 * 1024
MAX_QUEUE = 4096
MAX_HISTORY = date(2013, 12, 1)  # official EYE uploads window; advance weekly
SCHEMA = 4
TOKEN = re.compile(r"^[\x21-\x7e]{1,900}$")
OID = re.compile(r"^oai:openimages\.eu:([0-9]{1,12})$")
NASA_ID = re.compile(r"^[A-Za-z0-9 _().&'+,-]{1,140}$")
UUID = re.compile(r"^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
NON_PROGRAM = re.compile(r"\b(?:trailer|teaser|promo|excerpt|behind the scenes|making of|preview|showreel|b[ -]?roll)\b", re.I)
LANES = (
    ("open-images-recent", "open-images"),
    ("blender", "blender"),
    ("nasa-earth", "nasa"),
    ("open-images-history", "open-images"),
    ("nasa-space", "nasa"),
)
PROVIDERS = {
    "open-images": ("www.openbeelden.nl", "/feeds/oai/", "https://www.openbeelden.nl/api.en"),
    "blender": ("video.blender.org", "/api/v1/video-channels/blender_open_movies/videos", "https://docs.joinpeertube.org/api-rest-reference/api/video-channels.html"),
    "nasa": ("images-api.nasa.gov", "/search", "https://images.nasa.gov/docs/images.nasa.gov_api_docs.pdf"),
}
LICENSES = re.compile(r"^https?://creativecommons\.org/(?:licenses/(?:by|by-sa|by-nc|by-nc-sa|by-nd|by-nc-nd)/[1-4]\.0(?:/[a-z]{2})?|publicdomain/(?:mark|zero)/1\.0)/?$", re.I)
class FetchError(Exception):
    def __init__(self, reason, *, wait_s=0, timing=None):
        super().__init__(reason)
        self.reason, self.wait_s, self.timing = reason, wait_s, timing or {}

def now_utc():
    return datetime.now(timezone.utc)

def clean(v, maxlen=250):
    return " ".join(v.split())[:maxlen] if isinstance(v, str) else ""

def uint(v):
    return type(v) is int and v >= 0


def fresh(day):
    return {"schema": SCHEMA, "cursor": 0, "lanes": {k: {"page": 1, "token": "", "from": MAX_HISTORY.isoformat() if k.endswith("history") else (day-timedelta(days=7)).isoformat(), "until": (MAX_HISTORY+timedelta(days=6)).isoformat() if k.endswith("history") else day.isoformat()} for k,_ in LANES},
            "cooldown": {}, "queue": {}}

def load_json(data):
    def pairs(rows):
        d = {}
        for k,v in rows:
            if k in d: raise ValueError("duplicate key")
            d[k]=v
        return d
    def invalid(_): raise ValueError("invalid numeric constant")
    return json.loads(data, object_pairs_hook=pairs, parse_constant=invalid)

def parse_day(value):
    if not isinstance(value,str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",value):
        raise ValueError("invalid date cursor")
    return date.fromisoformat(value)

def validate_state(s):
    if not isinstance(s,dict) or s.get("schema")!=SCHEMA or set(s)!= {"schema","cursor","lanes","cooldown","queue"}:
        raise ValueError("invalid state schema")
    if not uint(s["cursor"]) or s["cursor"]>=len(LANES) or set(s["lanes"])!={k for k,_ in LANES}:
        raise ValueError("invalid state lanes")
    for l in s["lanes"].values():
        if not isinstance(l,dict) or set(l)!={"page","token","from","until"} or not uint(l["page"]) or not 1<=l["page"]<=100 or not isinstance(l["token"],str) or (l["token"] and not TOKEN.fullmatch(l["token"])):
            raise ValueError("invalid lane cursor")
        if parse_day(l["from"])>parse_day(l["until"]): raise ValueError("reversed date cursor")
    if not isinstance(s["cooldown"],dict) or any(k not in PROVIDERS or not uint(v) for k,v in s["cooldown"].items()):
        raise ValueError("invalid cooldown")
    q=s["queue"]
    if not isinstance(q,dict) or len(q)>MAX_QUEUE: raise ValueError("invalid queue")
    for k,v in q.items():
        if not isinstance(v,dict) or v.get("id")!=k or v.get("provider") not in PROVIDERS or type(v.get("withdrawn")) is not bool or not uint(v.get("first_seen")) or not uint(v.get("last_seen")) or v["last_seen"]<v["first_seen"]:
            raise ValueError("invalid record")
        # Restored cache cannot supply a new outbound address. Re-derive all stored candidate fields.
        original=v.get("publisher_id","")
        expected=candidate(v["provider"],original,v.get("title"),v.get("rights_claim"),v.get("duration_s"),v.get("modified"))
        if not expected or k!=expected["id"] or any(v.get(f)!=val for f,val in expected.items()):
            raise ValueError("invalid candidate cache")
    return s

def atomic_json(path, value):
    data=(json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2)+"\n").encode()
    if len(data)>MAX_STATE: raise ValueError("state/report exceeds byte ceiling")
    tmp=path.with_name(path.name+".tmp")
    tmp.write_bytes(data); tmp.replace(path)

def candidate(provider, ident, title, license_claim=None, duration=None, modified=None):
    title=clean(title)
    if not title or not isinstance(ident,str) or NON_PROGRAM.search(title): return None
    if provider=="open-images" and ident.isascii() and ident.isdigit() and 1<=len(ident)<=12:
        landing="https://www.openbeelden.nl/media/"+ident
    elif provider=="nasa" and NASA_ID.fullmatch(ident):
        landing="https://images.nasa.gov/details/"+quote(ident,safe="")
    elif provider=="blender" and UUID.fullmatch(ident):
        landing="https://video.blender.org/videos/watch/"+ident
    else: return None
    claim=clean(license_claim,140)
    if not LICENSES.fullmatch(claim): claim=None
    dur=duration if uint(duration) and duration>0 and duration<=24*3600 else None
    if dur is not None and dur<90: return None  # very short archive material is not a programme lead
    if modified:
        try: modified=parse_day(modified).isoformat()
        except ValueError: modified=None
    return {"id":provider+":"+ident,"provider":provider,"publisher_id":ident,
            "title":title,"item_page":landing,"rights_evidence_url":landing,
            "rights_claim":claim,"duration_s":dur,"modified":modified,
            "reviewed":False,"probe_allowed":False,"publish_allowed":False}

def text_child(parent, name):
    found=[x for x in parent.iter() if x.tag.rsplit("}",1)[-1]==name and x.text and x.text.strip()]
    return clean(found[0].text,300) if found else ""

def iso_duration(v):
    m=re.fullmatch(r"PT(?:(\d{1,2})H)?(?:(\d{1,4})M)?(?:(\d{1,5})(?:\.\d+)?S)?",v or "")
    return sum(int(n or "0")*mult for n,mult in zip(m.groups(),(3600,60,1))) if m and any(m.groups()) else None

def parse_oai(body):
    if re.search(br"<!\s*(?:DOCTYPE|ENTITY)",body,re.I): raise ValueError("XML declaration not allowed")
    root=ET.fromstring(body)
    ns={"o":"http://www.openarchives.org/OAI/2.0/"}
    if root.tag!="{http://www.openarchives.org/OAI/2.0/}OAI-PMH": raise ValueError("not OAI-PMH")
    err=root.find("o:error",ns)
    if err is not None:
        if err.get("code")=="noRecordsMatch": return [],"",0,[]
        raise ValueError("OAI error "+clean(err.get("code"),40))
    lr=root.find("o:ListRecords",ns)
    if lr is None: raise ValueError("missing OAI records")
    rows=lr.findall("o:record",ns)
    if len(rows)>100: raise ValueError("too many OAI records")
    ret=[]; deleted=[]
    for rec in rows:
        h=rec.find("o:header",ns); md=rec.find("o:metadata",ns)
        if h is None: raise ValueError("missing OAI header")
        oid=text_child(h,"identifier")
        m=OID.fullmatch(oid)
        if not m: raise ValueError("invalid OAI identity")
        if h.get("status")=="deleted": deleted.append("open-images:"+m[1]); continue
        if md is None: raise ValueError("missing OAI metadata")
        if text_child(md,"type").lower() not in {"video","movingimage","moving image","http://purl.org/dc/dcmitype/movingimage"}: continue
        title=text_child(md,"title")
        claim=text_child(md,"license") or text_child(md,"rights")
        duration=iso_duration(text_child(md,"extent"))
        c=candidate("open-images",m[1],title,claim,duration,text_child(h,"datestamp")[:10])
        if c: ret.append(c)
    tok=lr.find("o:resumptionToken",ns)
    token=tok.text.strip() if tok is not None and tok.text else ""
    if token and not TOKEN.fullmatch(token): raise ValueError("invalid token")
    return ret,token,len(rows),deleted

def parse_json(provider,body,page):
    d=load_json(body)
    if provider=="blender": rows=d["data"]; total=d["total"]
    else: rows=d["collection"]["items"]; total=d["collection"]["metadata"]["total_hits"]
    if not isinstance(rows,list) or len(rows)>PAGE_SIZE or not uint(total): raise ValueError("invalid results")
    if len(rows)!=min(PAGE_SIZE,max(0,total-(page-1)*PAGE_SIZE)): raise ValueError("inconsistent results count")
    ret=[]
    for row in rows:
        if provider=="blender":
            a,ch,pr=row.get("account",{}),row.get("channel",{}),row.get("privacy",{})
            if row.get("isLocal") is not True or type(pr.get("id")) is not int or pr["id"]!=1 or a.get("host")!="video.blender.org" or a.get("name")!="blender" or ch.get("host")!="video.blender.org" or ch.get("name")!="blender_open_movies": continue
            # No license code mapping presumed. No media/source URL copied.
            c=candidate(provider,row.get("uuid"),row.get("name"),None,row.get("duration"))
        else:
            items=row["data"]
            if not isinstance(items,list) or len(items)!=1: raise ValueError("invalid NASA metadata")
            v=items[0]
            if v.get("media_type")!="video": continue
            c=candidate(provider,v.get("nasa_id"),v.get("title"),None,None,clean(v.get("date_created"))[:10])
        if c: ret.append(c)
    return ret,"",len(rows),total

def retry_after(v, now):
    if v and v.isdigit(): return min(7*86400,max(60,int(v)))
    try: return min(7*86400,max(60,int((parsedate_to_datetime(v)-now).total_seconds())))
    except (TypeError, ValueError, OverflowError): return 86400

def url_query(lane, cursor):
    provider=dict(LANES)[lane]
    host,path,_=PROVIDERS[provider]
    if provider=="open-images":
        query={"verb":"ListRecords","resumptionToken":cursor["token"]} if cursor["token"] else {"verb":"ListRecords","metadataPrefix":"oai_oi","from":cursor["from"],"until":cursor["until"]}
        if not cursor["token"] and lane.endswith("history"): query["set"]="eye"
    elif provider=="blender":
        query={"start":(cursor["page"]-1)*PAGE_SIZE,"count":PAGE_SIZE,"sort":"-publishedAt"}
    else: query={"media_type":"video","q":"Earth documentary" if lane=="nasa-earth" else "space documentary","page":cursor["page"],"page_size":PAGE_SIZE}
    return provider,host,path+"?"+urlencode(query)

def fetch_metadata(provider,host,path):
    # Host and exact route selected in code; no list-provided URLs, redirects or private network.
    expected_host,expected_path,_=PROVIDERS[provider]
    if host!=expected_host or not path.startswith(expected_path+"?"): raise ValueError("wrong endpoint")
    conn=http.client.HTTPSConnection(host,443,timeout=7,context=ssl.create_default_context())
    start=time.monotonic(); timing={}
    try:
        conn.connect()
        timing["connect_tls_dns_ms"]=round((time.monotonic()-start)*1000)
        conn.request("GET",path,headers={"User-Agent":"LiteFlix-Authorized-Metadata-Review/0.1","Accept":"application/xml,text/xml" if provider=="open-images" else "application/json"})
        rsp=conn.getresponse()
        timing["http_status"]=rsp.status
        timing["headers_elapsed_ms"]=round((time.monotonic()-start)*1000)
        if rsp.status in (401,403,429,451): raise FetchError("http_"+str(rsp.status),wait_s=retry_after(rsp.getheader("Retry-After"),now_utc()),timing=timing)
        if rsp.status!=200: raise FetchError("http_"+str(rsp.status),wait_s=3600,timing=timing)
        ctype=(rsp.getheader("Content-Type") or "").split(";")[0].lower()
        if ctype not in ({"application/xml","text/xml","application/oai+xml"} if provider=="open-images" else {"application/json"}):
            raise FetchError("unexpected_metadata_mime",wait_s=86400,timing=timing)
        length=rsp.getheader("Content-Length")
        if length is not None and (not length.isdigit() or int(length)>MAX_RESPONSE): raise FetchError("metadata_size_limit",wait_s=86400,timing=timing)
        chunks=[]; size=0
        while size<=MAX_RESPONSE:
            if time.monotonic()-start>15: raise FetchError("total_metadata_timeout",wait_s=3600,timing=timing)
            chunk=rsp.read(min(65536,MAX_RESPONSE-size+1))
            if not chunk: break
            chunks.append(chunk);size+=len(chunk)
        if size>MAX_RESPONSE: raise FetchError("metadata_size_limit",wait_s=86400,timing=timing)
        timing["metadata_bytes"]=size; timing["elapsed_ms"]=round((time.monotonic()-start)*1000)
        return b"".join(chunks),timing
    except ssl.SSLError as exc:
        timing["elapsed_ms"]=round((time.monotonic()-start)*1000)
        raise FetchError("tls_error",wait_s=86400,timing=timing) from exc
    except (TimeoutError,OSError,http.client.HTTPException) as exc:
        timing["elapsed_ms"]=round((time.monotonic()-start)*1000)
        raise FetchError("metadata_network_error",wait_s=3600,timing=timing) from exc
    finally: conn.close()

def advance(lane,cur,token,rows,total,day):
    if lane.startswith("open-images"):
        if token:
            if token==cur["token"]: raise ValueError("unchanged OAI continuation token")
            cur["token"]=token
        else:
            cur["token"]=""
            if lane.endswith("history"):
                d=parse_day(cur["until"])+timedelta(days=1)
                if d>day: d=MAX_HISTORY
                cur["from"]=d.isoformat();cur["until"]=min(d+timedelta(days=6),day).isoformat()
            else:
                cur["from"]=(day-timedelta(days=7)).isoformat();cur["until"]=day.isoformat()
    else:
        cur["page"]=cur["page"]+1 if cur["page"]<100 and cur["page"]*PAGE_SIZE<total else 1

def rank(c):
    # These are review priorities only. Neither title, rights label nor duration is playback evidence.
    duration=c["duration_s"] or 0
    claim=c["rights_claim"] or ""
    permissive = "/publicdomain/" in claim or "/licenses/by/" in claim or "/licenses/by-sa/" in claim
    return (30 if duration>=900 else 15 if duration>=180 else 0) + (20 if permissive else 0)

def review_gate(item, proof):
    # Interface for future explicit human review. Discovery never passes/bypasses this gate.
    if item.get("withdrawn") is True or not isinstance(proof,dict) or proof.get("item_id")!=item["id"]: return False
    if proof.get("reviewed") is not True or proof.get("scope")!="authorized-private-playback" or proof.get("rights") not in {"public-domain","explicit-permission"}: return False
    if proof.get("music_status")!="verified-no-protected-music": return False
    if not clean(proof.get("rights_evidence")) or not clean(proof.get("audio_evidence")): return False
    return proof.get("complete_program") is True

def independent_service_count(evidence, edition_id):
    # Only an independently verified publishing operator for the same complete edition.
    return len({e["operator"] for e in evidence if isinstance(e,dict) and e.get("operator_verified") is True
                and clean(e.get("operator")) and clean(e.get("operator_evidence"))
                and e.get("edition_id")==edition_id and clean(edition_id) and e.get("edition_match_verified") is True
                and e.get("technical_pass") is True and uint(e.get("width")) and e["width"]>=1920
                and uint(e.get("height")) and e["height"]>=1080})

def scout(state, stamp, reader, budget=2):
    s=copy.deepcopy(validate_state(state)); day=stamp.date(); epoch=int(stamp.timestamp())
    if not uint(budget) or budget>LIMIT or budget<1: raise ValueError("invalid request budget")
    results=[]; new=[]; updates=0; withdrawn=0; calls=0; scanned=0
    while calls<budget and scanned<len(LANES):
        idx=s["cursor"]; lane,provider=LANES[idx]; s["cursor"]=(idx+1)%len(LANES); scanned+=1
        if s["cooldown"].get(provider,0)>epoch:
            results.append({"lane":lane,"state":"cooldown"}); continue
        if len(s["queue"])>=MAX_QUEUE:
            results.append({"lane":lane,"state":"queue_full_no_eviction"}); break
        calls+=1; _,host,path=url_query(lane,s["lanes"][lane])
        try:
            body,timing=reader(provider,host,path)
            if provider=="open-images": entries,token,n,deleted=parse_oai(body); total=None
            else: entries,token,n,total=parse_json(provider,body,s["lanes"][lane]["page"]); deleted=[]
            if len({e["id"] for e in entries})!=len(entries) or set(deleted)&{e["id"] for e in entries}: raise ValueError("duplicate publisher ID in page")
            if len(s["queue"])+sum(e["id"] not in s["queue"] for e in entries)>MAX_QUEUE: raise FetchError("queue_full_no_eviction",wait_s=0,timing=timing)
            # Advance only after successfully validating full page and transition.
            cur=copy.deepcopy(s["lanes"][lane]); advance(lane,cur,token,n,total,day)
            for key in deleted:
                if key in s["queue"] and not s["queue"][key]["withdrawn"]:
                    s["queue"][key]["withdrawn"]=True; s["queue"][key]["last_seen"]=epoch; withdrawn+=1
            for c in entries:
                old=s["queue"].get(c["id"])
                if old is None: new.append(c["id"])
                else: updates+=1
                s["queue"][c["id"]]={**c,"first_seen":old["first_seen"] if old else epoch,"last_seen":epoch,"withdrawn":False}
            s["lanes"][lane]=cur; s["cooldown"].pop(provider,None)
            results.append({"lane":lane,"state":"metadata_ok","returned":n,"queued":len(entries),**timing})
        except FetchError as exc:
            if exc.wait_s: s["cooldown"][provider]=epoch+exc.wait_s
            # A large archival response can be retried in a smaller date interval only after provider cooldown. Never skip dates.
            if lane.endswith("history") and exc.reason in {"metadata_size_limit","total_metadata_timeout","metadata_network_error"}:
                cur=s["lanes"][lane]; begin=parse_day(cur["from"]); end=parse_day(cur["until"])
                if end>begin: cur["until"]=(begin+timedelta(days=(end-begin).days//2)).isoformat();cur["token"]=""
            results.append({"lane":lane,"state":exc.reason,**exc.timing})
        except (ValueError,TypeError,KeyError,AttributeError,ET.ParseError):
            s["cooldown"][provider]=epoch+86400
            results.append({"lane":lane,"state":"invalid_metadata_shape"})
    report={"mode":"publisher_metadata_review_only","as_of":stamp.isoformat(),"request_budget":budget,
            "metadata_requests":calls,"metadata_valid_pages":sum(r["state"]=="metadata_ok" for r in results),
            "measurement_outcome":"metadata_response_only" if any(r["state"]=="metadata_ok" for r in results) else "no_valid_metadata_page",
            "cumulative_queued":len(s["queue"]),"active_review_queue":sum(not c["withdrawn"] for c in s["queue"].values()),
            "new_metadata_candidates":len(new),"updated_metadata_records":updates,"withdrawn_this_run":withdrawn,
            "actual_media_requests":0,"actual_media_evidence":0,"actual_full_decode":0,
            "actual_independent_dual_routes":0,"actual_phone":0,"actual_tv":0,"formal_available":0,
            "publish_allowed":False,"results":results,
            "new_candidates":[s["queue"][i] for i in new],
            "review_priority":[{"id":c["id"],"title":c["title"],"item_page":c["item_page"],"score":rank(c),"probe_allowed":False}
                for c in sorted((c for c in s["queue"].values() if not c["withdrawn"]),key=lambda c:(-rank(c),c["id"]))[:50]]}
    return s,report

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--state-dir",required=True);p.add_argument("--budget",type=int,default=2)
    p.add_argument("--online",action="store_true",help="request metadata only; default offline fixture")
    a=p.parse_args(); dest=Path(a.state_dir);dest.mkdir(parents=True,exist_ok=True)
    stamp=now_utc(); state_file=dest/"metadata-state.json"; report_file=dest/"metadata-report.json"
    # Never reuse online state with synthetic fixtures or vice versa.
    if not a.online:
        from authorized_source_fixture import fixture_reader
        state_file=dest/"offline-fixture-state.json";report_file=dest/"offline-fixture-report.json"
    if state_file.exists():
        if state_file.stat().st_size>MAX_STATE: raise ValueError("state file too large")
        state=validate_state(load_json(state_file.read_bytes()))
    else: state=fresh(stamp.date())
    new,report=scout(state,stamp,fetch_metadata if a.online else fixture_reader,a.budget)
    report["fixture"]=not a.online
    atomic_json(state_file,new);atomic_json(report_file,report)
    print(json.dumps({k:v for k,v in report.items() if k not in {"new_candidates","review_priority"}},ensure_ascii=True,indent=2))

if __name__=="__main__": main()
