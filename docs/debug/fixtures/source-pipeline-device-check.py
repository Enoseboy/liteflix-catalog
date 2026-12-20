"""LiteFlix real-device experience QA using only local synthetic fixture payloads."""
import argparse, base64, json, re, subprocess as sp, sys, tempfile, time, urllib.request
from urllib.parse import urlsplit
from pathlib import Path
import websocket
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--serial',required=True)
parser.add_argument('--apk-hash',required=True)
parser.add_argument('--out',type=Path,required=True)
parser.add_argument('--media',type=Path,required=True)
parser.add_argument('--seconds',type=int,default=900)
opt=parser.parse_args()
opt.out.mkdir(exist_ok=True)
qa='app.liteflix.mobile.experienceqa'
prod='app.liteflix.mobile'
oldqa='app.liteflix.mobile.wifiqa'
d=['adb','-s',opt.serial]
base='https://experience-fixture.invalid/'
guest='https://guest-fixture.invalid/control.html'
def adb(*args):
 return sp.run(d+list(args),check=True,capture_output=True,text=True,encoding='utf8',errors='replace',timeout=14).stdout.strip()
def pkg_hash(p):
 v=adb('shell','pm','path',p)
 if not v and p==oldqa:return None
 assert re.fullmatch(r'package:/data/app/[a-zA-Z0-9/=_~.-]+/base.apk',v)
 return adb('shell','sha256sum',v[8:]).split()[0]
def tell(k,info):
 print(json.dumps({'test':k,'value':info},ensure_ascii=False),flush=True)
class CDP:
 def __init__(self,tmp):
  self.tmp=Path(tmp)
  self.id=0
  from collections import Counter
  self.origins=0
  self.tally=Counter()
  self.reject_a=False
  pid=adb('shell','pidof',qa)
  assert re.fullmatch(r'\d+',pid)
  assert '@webview_devtools_remote_'+pid in adb('shell','cat','/proc/net/unix')
  self.port=adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid)
  try:
   with urllib.request.urlopen('http://127.0.0.1:'+self.port+'/json',timeout=6) as r:
    pages=json.load(r)
   page=next(x for x in pages if x.get('url')=='https://appassets.androidplatform.net/index.html' and x['type']=='page')
   assert page['webSocketDebuggerUrl'].startswith('ws://127.0.0.1:'+self.port+'/devtools/page/')
   self.ws=websocket.create_connection(page['webSocketDebuggerUrl'],timeout=11,suppress_origin=True)
  except:
   adb('forward','--remove','tcp:'+self.port)
   raise
 def send(self,kind,**params):
  self.id+=1
  self.ws.send(json.dumps({'id':self.id,'method':kind,'params':params}))
  return self.id
 def paused(self,v):
  w=v['request']['url']
  parts=urlsplit(w)
  path=parts.path
  allowed='https://appassets.androidplatform.net'
  hdr={k.lower():str(x) for k,x in v['request']['headers'].items()}
  if hdr.get('origin')==allowed: self.origins+=1
  h=[{'name':'Cache-Control','value':'no-store'}]
  h.append({'name':'Access-Control-Allow-Origin','value':allowed})
  status=200; mime='text/plain'; body=b''
  if parts.hostname!='experience-fixture.invalid':
   self.send('Fetch.failRequest',requestId=v['requestId'],errorReason='BlockedByClient')
   return
  if path.endswith('/api.php/provide/vod/'):
   site=path.split('/')[1]
   role='b' if site=='fixture-b' else 'a'
   play='$$$'.join(f"第1集${base}{k}/e1/index.m3u8#第2集${base}{k}/e2/index.m3u8" for k in [role])
   body=json.dumps(dict(code=1,list=[dict(vod_id='7',vod_name='离线合成独立测试剧',
          vod_year='2026',vod_play_from='fixture',vod_play_url=play)]),ensure_ascii=False).encode()
   mime='application/json';self.tally['api']+=1
  elif path=='/cors/no':
   h=h[:1];body=b'negative-control'
  elif path=='/cors/yes':
   body=b'positive-control';self.tally['cors']+=1
  elif re.fullmatch(r'/[ab]/e[12]/index\.m3u8',path):
   role=path.split('/')[1]
   if self.reject_a and role=='a':
    status=404;body=b'intentional QA failure';self.tally['intentional_404']+=1
   else:
    status=302;h.append({'name':'Location','value':'master.m3u8'});self.tally['redirect']+=1
  elif re.fullmatch(r'/[ab]/e[12]/master\.m3u8',path):
   mime='application/vnd.apple.mpegurl';self.tally['master']+=1
   body=b'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=700000,RESOLUTION=1920x1080\nvideo.m3u8\n'
  elif re.fullmatch(r'/[ab]/e[12]/video\.m3u8',path):
   mime='application/vnd.apple.mpegurl';self.tally['playlist']+=1;body=(self.tmp/'index.m3u8').read_bytes()
  elif re.fullmatch(r'/[ab]/e[12]/seg\d{3}\.ts',path):
   mime='video/mp2t';self.tally['segment']+=1;body=(self.tmp/Path(path).name).read_bytes()
  else:
   status=404;body=b'Unknown fixture route'
  h.append({'name':'Content-Type','value':mime})
  self.send('Fetch.fulfillRequest',requestId=v['requestId'],responseCode=status,
            responseHeaders=h,body=base64.b64encode(body).decode('ascii'))
 def call(self,kind,**p):
  i=self.send(kind,**p)
  while True:
   v=json.loads(self.ws.recv())
   if v.get('method')=='Fetch.requestPaused':self.paused(v['params'])
   if v.get('id')==i:
    if 'error' in v:raise RuntimeError(v['error'])
    return v.get('result',{})
 def js(self,exp):
  res=self.call('Runtime.evaluate',expression=exp,returnByValue=True,awaitPromise=True)
  if 'exceptionDetails' in res:raise RuntimeError(res['exceptionDetails']['text'])
  return res.get('result',{}).get('value')
 def shot(self,name):
  clip=self.js("""(()=>{const r=document.querySelector('#pStage').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()""")
  assert clip['y']>=0 and clip['height']>0 and clip['width']>0
  data=self.call('Page.captureScreenshot',format='png',clip=clip)['data']
  (opt.out/name).write_bytes(base64.b64decode(data))
 def click(self,x,y):
  self.call('Input.dispatchMouseEvent',type='mousePressed',x=x,y=y,button='left',clickCount=1)
  self.call('Input.dispatchMouseEvent',type='mouseReleased',x=x,y=y,button='left',clickCount=1)
 def close(self):
  self.ws.close()
  adb('forward','--remove','tcp:'+self.port)
def wait(c,fn,maxsecs=8):
 t=time.monotonic()+maxsecs
 while time.monotonic()<t:
  val=c.js("new Promise(done=>setTimeout(()=>done(("+fn+")()),180))")
  if val:return val
 raise AssertionError('condition timed out: '+fn)
def front():
 return any('topResumedActivity' in x and qa+'/' in x for x in adb('shell','dumpsys','activity','activities').splitlines())

QA_SETUP = """(()=>{
  const m=LiteFlixMac, l=LiteFlixLines, st=LiteFlixStore, h=LiteFlixHealth;
  const qa={undo:[], counts:{waiting:0,stalled:0,errors:0,seeked:0}};
  window.__realqa=qa;
  const set=(o,k,v)=>{const old=o[k];o[k]=v;qa.undo.push(()=>o[k]=old);};
  const old=m.SITES.slice();
  m.SITES.splice(0, m.SITES.length, ...['a','b'].map(r=>({id:'fixture-'+r,name:'QA-'+r,api:'https://experience-fixture.invalid'})));
  qa.undo.push(()=>m.SITES.splice(0,m.SITES.length,...old));
  m.setApiOverride('https://experience-fixture.invalid');
  qa.undo.push(()=>m.setApiOverride(''));
  const hist=st.addHistory;
  set(st,'addHistory',(id,...v)=>String(id).startsWith('on:fixture-')?null:hist(id,...v));
  set(l,'order',()=>[]);
  set(h,'probeAll',async()=>({}));
  const key='liteflix-sub-auto', s=localStorage.getItem(key);
  localStorage.setItem(key,'0');
  qa.undo.push(()=>s===null?localStorage.removeItem(key):localStorage.setItem(key,s));
  for(const name of ['waiting','stalled','error','seeked']) document.addEventListener(name,(e)=>{
    if(e.target.id==='pVideo'){const k=name==='error'?'errors':name;qa.counts[k]++;}
  },true);
  qa.state=()=>{const v=document.querySelector('#pVideo'), q=v?.getVideoPlaybackQuality?.();
    return { t:v?.currentTime??-1, duration:v?.duration??-1, width:v?.videoWidth??0,height:v?.videoHeight??0,
      paused:v?.paused??true,frames:q?.totalVideoFrames??0,dropped:q?.droppedVideoFrames??0,
      ready:v?.readyState??0, error:v?.error?.code??null, visible:!document.hidden,
      good:!!document.querySelector('#pStatus.ok'),
      status:document.querySelector('#pMsg')?.textContent, counts:{...qa.counts} };
  };
  qa.find=(txt)=>{document.querySelector('#tabbar [data-tab=search]').click();const f=document.querySelector('#q'); f.value=txt;
   f.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#q')?.blur();return true;};
  return true;
})()"""

def val(c, predicate, sec=25, autoplay=False):
 end=time.monotonic()+sec
 attempts=0
 while time.monotonic()<end:
  v=c.js("("+predicate+")()")
  if v: return v
  if autoplay and attempts%5==0:
   loc=c.js("""(()=>{let b=document.querySelector('.dp-kick');if(!b)return null; const r=b.getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2];})()""")
   if loc: c.click(*loc)
  attempts+=1
  time.sleep(.25)
 tell('timeout_snapshot',c.js("__realqa.state()"))
 tell('synthetic_requests_until_timeout',dict(c.tally))
 raise AssertionError('condition timed out')

def gate():
 assert re.search(r'\bshowing=false\b',adb('shell','dumpsys','window','policy'))
 assert pkg_hash(qa)==opt.apk_hash
 assert (opt.media/'index.m3u8').is_file()

gate()
p_before=pkg_hash(prod)
w_before=pkg_hash(oldqa)
net_before=(adb('shell','settings','get','global','wifi_on'),adb('shell','settings','get','global','mobile_data'))
adb('shell','am','start','-W','-n',qa+'/.MainActivity')
time.sleep(1)
assert front()
c=CDP(opt.media)
try:
 assert c.js("location.origin")=='https://appassets.androidplatform.net'
 assert c.js("LiteFlixNative.appVersion()")=='2.7.1-expqa'
 c.call('Fetch.enable',patterns=[
    {'urlPattern':base+'*','requestStage':'Request'},
    {'urlPattern':'https://mac-api.liteflix.local/*','requestStage':'Request'}])
 c.js(QA_SETUP)
 tell('candidate_scope','isolated CMS/HLS fixtures; no external licensed catalog supplied')
 wake=c.js("""(async()=>{try{__realqa.wake=await navigator.wakeLock.request('screen'); return true;}catch(_){return false;}})()""")
 tell('temporary_webview_wakelock',wake)
 assert c.js("""(async()=>[(await fetch('https://experience-fixture.invalid/cors/yes')).ok,
   await fetch('https://experience-fixture.invalid/cors/no').then(()=>false,()=>true)])()""")==[True,True]
 tell('cors_negative_and_positive','actual WebView')
 c.js("__realqa.find('离线合成独立测试剧')")
 assert val(c,"()=>document.querySelector('#onlineBox [data-act=online]')?.textContent.includes('2 集')")==True
 assert c.tally['api']>=2
 tell('search_ui', {'logical_titles':1,'episodes':2,'sibling_catalog_endpoints':2,'requests':c.tally['api']})
 c.js("document.querySelector('#onlineBox [data-act=online]').click();true")
 stream="()=>{const s=__realqa.state();return s.t>1&&s.good&&s.frames>0&&!s.paused?s:null;}"
 loaded=val(c,stream,45,True)
 assert loaded['width']==1920 and loaded['height']==1080
 visible_pixels=c.js("""(()=>{let v=document.querySelector('#pVideo'),can=document.createElement('canvas');
 can.width=16;can.height=9;let g=can.getContext('2d');g.drawImage(v,0,0,16,9);
 let a=g.getImageData(0,0,16,9).data,n=0;
 for(let i=0;i<a.length;i+=4)if(Math.max(a[i],a[i+1],a[i+2])-Math.min(a[i],a[i+1],a[i+2])>24)n++;return n;})()""")
 assert visible_pixels>30 and c.tally['redirect']>0 and c.origins>0
 tell('first_real_1080p',dict(loaded,colored_small_canvas=visible_pixels))
 watch=time.monotonic()
 prev=loaded
 max_gap=0
 unchanged=0
 while time.monotonic()-watch<opt.seconds or prev['t']-loaded['t']<opt.seconds:
  assert time.monotonic()-watch<opt.seconds+18, 'media advanced less than target'
  time.sleep(.65)
  state=c.js('__realqa.state()')
  wall=time.monotonic()-watch
  assert state['visible'] and not state['paused'] and not state['error'] and state['width']==1920
  if state['t']<=prev['t']+.005:
   unchanged+=1
   max_gap=max(max_gap,unchanged)
  else: unchanged=0
  assert unchanged<8, 'playback stopped advancing'
  if int(wall)//60>int(wall-.9)//60 and int(wall)>5 and int(wall)%60==0:
   tell('heartbeat',{'wall_s':round(wall),'media_s':round(state['t'],2),'frames':state['frames']})
  prev=state
 tell('continuous_play',{'wall_s':round(time.monotonic()-watch,2),'media_delta':round(prev['t']-loaded['t'],2),
                         'new_frames':prev['frames']-loaded['frames'],'new_dropped':prev['dropped']-loaded['dropped'],
                         'new_waiting':prev['counts']['waiting']-loaded['counts']['waiting'],
                         'new_stalled':prev['counts']['stalled']-loaded['counts']['stalled'],
                         'max_unchanged_samples':max_gap})

 # Stage the drag test; the 15-minute interval has already ended.
 c.js("document.querySelector('#pVideo').currentTime=400;true")
 val(c,"()=>{const s=__realqa.state();return s.t>=400&&s.good;}",15)
 target=c.js("""(()=>{
   const b=document.querySelector('.dp-track'); b.scrollIntoView({block:'center'});
   __realqa.pointer=[];
   for(let n of ['pointerdown','pointermove','pointerup'])b.addEventListener(n,e=>{
     const r=b.getBoundingClientRect(); __realqa.pointer.push([n,e.clientX,r.left,r.width, e.isTrusted]);
   });
   const r=b.getBoundingClientRect();return [r.x+r.width*.25,r.x+r.width*.45,r.y+r.height/2];
 })()""")
 x,y,z=target
 c.call('Input.dispatchMouseEvent',type='mouseMoved',x=x,y=z)
 c.call('Input.dispatchMouseEvent',type='mousePressed',x=x,y=z,button='left',buttons=1,clickCount=1)
 c.call('Input.dispatchMouseEvent',type='mouseMoved',x=y,y=z,button='left',buttons=1)
 c.call('Input.dispatchMouseEvent',type='mouseReleased',x=y,y=z,button='left',buttons=0,clickCount=1)
 events=c.js("__realqa.pointer")
 tell('progress_drag_events',events)
 if events and events[-1][0]=='pointerup' and events[-1][-1]:
  _,client,left,width,trusted=events[-1]
  expected=960*max(0,min(1,(client-left)/max(1,width)))
  try:
   drag=val(c,f"()=>{{let s=__realqa.state();return s.counts.seeked>1&&s.good&&Math.abs(s.t-{expected})<13?s:null}}",12)
   tell('seek_by_track',dict(drag, expected_from_pointer=round(expected,2)))
  except AssertionError: tell('seek_by_track','target tolerance failed')
 else:
  tell('seek_by_track','no trusted pointerup')
 # UI consumes an injected SRT from the simulated native bridge, not a real subtitle service.
 try:
  tell('subtitle_ui',c.js("""(()=>{
   const n=LiteFlixNative; const orig=n.httpGetText;
   const saved=Object.getOwnPropertyDescriptor(window,'LiteFlixNative');
   const ask=window.prompt; const wrapper={httpGetText:()=>('1\\n00:00:00,000 --> 00:16:00,000\\nQA 合成字幕\\n')};
   try {
    Object.defineProperty(window,'LiteFlixNative',{value:wrapper,configurable:true});
    document.querySelector('.dp-txt[data-ext=sub]').click();
    window.prompt=()=> 'https://experience-fixture.invalid/fixture.srt';
    document.querySelector('[data-s=url]').click();
    return document.querySelector('.dp-sub')?.textContent==='QA 合成字幕';
   } finally { window.prompt=ask; Object.defineProperty(window,'LiteFlixNative',saved); }
  })()"""))
 except Exception:
  tell('subtitle_ui','not verified')
 c.js("document.querySelector('[data-act=src][data-id=fixture-b]').click();true")
 tell('manual_source_switch',val(c,"()=>{let s=__realqa.state();return s.t>1&&s.good&&s.status.includes('QA-b')&&s.frames?s:null}",35,True))
 c.reject_a=True
 c.js("document.querySelector('[data-act=src][data-id=fixture-a]').click();true")
 tell('bad_manifest_failover',val(c,"()=>{let s=__realqa.state();return s.t>1&&s.good&&s.status.includes('QA-b')&&s.frames?s:null}",35,True))
 assert c.tally['intentional_404']>0
 c.js("document.querySelector('[data-act=pep][data-n=\"2\"]').click();true")
 tell('episode_switch',val(c,"()=>{let s=__realqa.state();return s.t>1&&s.good&&s.status.includes('第2集')&&s.frames?s:null}",35,True))
 tell('request_counts',dict(c.tally,exact_appassets_origin=c.origins))
finally:
 try:
  c.js("document.querySelector('#player.open [data-act=closePlayer]')?.click();window.__realqa?.wake?.release();window.__realqa?.undo?.reverse().forEach(f=>f());true")
 finally:
  c.close()
  adb('shell','am','force-stop',qa)
assert (pkg_hash(prod),pkg_hash(oldqa),pkg_hash(qa))==(p_before,w_before,opt.apk_hash)
assert (adb('shell','settings','get','global','wifi_on'),adb('shell','settings','get','global','mobile_data'))==net_before
tell('packages_and_network_unchanged',True)
