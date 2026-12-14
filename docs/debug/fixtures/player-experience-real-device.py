"""LiteFlix real-device experience QA using only local synthetic fixture payloads."""
import argparse, base64, json, re, subprocess as sp, sys, tempfile, time, urllib.request
from pathlib import Path
import imageio_ffmpeg, websocket
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--serial',required=True)
parser.add_argument('--apk-hash',required=True)
parser.add_argument('--out',type=Path,required=True)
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
  self.guest_reads=0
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
  status=200
  if w==guest:
   self.guest_reads+=1
   body=b"""<!doctype html><style>body{background:#252934;color:white}button{padding:14px}</style><button id="g">Fixture play</button><p id="o">guest waiting</p><script>g.onclick=()=>{o.textContent='fixture clicked';parent.postMessage({experienceQA:'clicked'},'*')};</script>"""
   mime='text/html'
  elif w.startswith(base):
   f=w[len(base):].split('?')[0]
   if re.fullmatch(r'(index\.m3u8|seg\d+\.ts)',f) and (self.tmp/f).is_file():
    body=(self.tmp/f).read_bytes()
    mime='application/vnd.apple.mpegurl' if f.endswith('.m3u8') else 'video/mp2t'
   else:
    body=b'Fixture route intentionally missing'
    mime='text/plain'
    status=404
  else:
   self.send('Fetch.failRequest',requestId=v['requestId'],errorReason='BlockedByClient')
   return
  self.send('Fetch.fulfillRequest',requestId=v['requestId'],responseCode=status,responseHeaders=[{'name':'Content-Type','value':mime},{'name':'Access-Control-Allow-Origin','value':'*'},{'name':'Cache-Control','value':'no-store'}],body=base64.b64encode(body).decode('ascii'))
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
health=("""
window.experienceState=()=>{const q=s=>document.querySelector(s),v=q('#pVideo'), r=q('.dp-kick')?.getBoundingClientRect();return{
play:!!q('.dp-kick'),w:r?.width,h:r?.height,waiting:q('#pWait')&&!q('#pWait').hidden,
status:q('#pMsg')?.textContent,good:q('#pStatus')?.classList.contains('ok'),
time:v?.currentTime, width:v?.videoWidth,height:v?.videoHeight,
wvwifi:LiteFlixNative.isPlaybackOnWifi?.(),webVisible:!!q('#pframe:not(.hide)')
}};true""")
setup="""(()=>{
  const q=s=>document.querySelector(s), A=window.__xp={}, L=LiteFlixLibrary, M=LiteFlixMac, H=LiteFlixHealth;
  A.undo=[];
  const set=(o,k,v)=>{const old=o[k];o[k]=v;A.undo.push(()=>{o[k]=old;})};
  const m={key:'synthetic-experience',name:'本地合成片源',year:2026,online:true,type:'movie'};
  const lookup=L.byId;set(L,'byId',(id)=>id===m.key?m:lookup(id));
  const h=LiteFlixStore.addHistory;set(LiteFlixStore,'addHistory',(id,...a)=>id===m.key?null:h(id,...a));
  const main=HTMLMediaElement.prototype.play;
  // Only the QA fixture video receives simulated autoplay denial; real device still decodes/plays after click.
  A.block=true;
  set(HTMLMediaElement.prototype,'play',function(){return A.block&&this.id==='pVideo'?Promise.reject(new DOMException('synthetic QA gesture gate','NotAllowedError')):main.apply(this,arguments)});
  const sub=localStorage.getItem('liteflix-sub-auto');
  localStorage.setItem('liteflix-sub-auto','0');A.undo.push(()=>sub===null?localStorage.removeItem('liteflix-sub-auto'):localStorage.setItem('liteflix-sub-auto',sub));
  set(LiteFlixLines,'order',()=>A.web?[{id:'guestqa',label:'合成网页'}]:[]);
  set(LiteFlixLines,'urlFor',()=>A.web||'');
  set(H,'probeAll',async()=>({}));
  const source={site:M.SITES[0],label:'合成片段',url:'https://experience-fixture.invalid/index.m3u8'};
  set(M,'resolve',()=>new Promise(res=>{A.resolve=()=>res({primary:source,all:[source]});}));
  set(M,'resolveOn',()=>Promise.resolve(source));
  A.open=()=>{const b=document.createElement('button');b.dataset.act='play';b.dataset.key=m.key;b.dataset.line=A.web?'guestqa':'';document.body.append(b);b.click();b.remove();};
  window.addEventListener('message', e=>{if(e.origin==='https://guest-fixture.invalid'&&e.data?.experienceQA==='clicked')A.guestClicked=true;});
  return A.open();
})()"""
p_before=pkg_hash(prod)
w_before=pkg_hash(oldqa)
assert pkg_hash(qa)==opt.apk_hash
net_before=(adb('shell','settings','get','global','wifi_on'),adb('shell','settings','get','global','mobile_data'))
assert re.search(r'\bshowing=false\b',adb('shell','dumpsys','window','policy'))
with tempfile.TemporaryDirectory(prefix='liteflix-experience-qa-') as tmp:
 sp.run([imageio_ffmpeg.get_ffmpeg_exe(),'-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=640x360:rate=25','-t','24','-an','-c:v','libx264','-preset','ultrafast','-crf','26','-pix_fmt','yuv420p','-g','50','-sc_threshold','0','-hls_time','2','-hls_playlist_type','vod','-hls_segment_filename',str(Path(tmp)/'seg%02d.ts'),str(Path(tmp)/'index.m3u8')],check=True)
 adb('shell','am','start','-W','-n',qa+'/.MainActivity')
 time.sleep(1)
 assert front()
 c=CDP(tmp)
 try:
  assert c.js("LiteFlixNative.appVersion()")=='2.7.1-expqa'
  assert c.js("""(()=>{const q=s=>document.querySelector(s);q('[data-tab=me]').click();q('[data-act=appversion]').click();return q('#toast').textContent})()""")=='Player QA: OTA disabled'
  c.call('Fetch.enable',patterns=[{'urlPattern':base+'*','requestStage':'Request'},{'urlPattern':guest,'requestStage':'Request'}])
  c.js(health)
  c.js(setup)
  r=c.js("experienceState()")
  assert r['waiting'] and not r['play'] and not r['good']
  tell('dark_waiting',r)
  # Waiting is asserted through the real WebView DOM.
  c.js("__xp.resolve()")
  r=wait(c,"()=>{const s=experienceState();return s.play?s:null}")
  tell('compact_button_simulated_autoplay_denial',r)
  assert 44<=r['h']<=56 and r['w']<130 and not r['good']
  c.shot('realdevice-player-manual.png')
  x,y=c.js("(()=>{const r=document.querySelector('.dp-kick').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
  c.js("__xp.block=false")
  c.click(x,y)
  r=wait(c,"()=>{const s=experienceState();return s.time>=1&&s.good?s:null}")
  tell('real_hls_video_after_tap',r)
  assert r['width']==640 and r['height']==360 and not r['play'] and not r['waiting']
  observed=c.js("""(()=>{
     const v=document.querySelector('#pVideo');
     const can=document.createElement('canvas');can.width=160;can.height=90;
     const ctx=can.getContext('2d',{willReadFrequently:true});ctx.drawImage(v,0,0,160,90);
     const data=ctx.getImageData(0,0,160,90).data;let colored=0;
     for(let i=0;i<data.length;i+=4){if(Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2])>24)colored++}
     return {colored,frames:v.getVideoPlaybackQuality?.().totalVideoFrames,png:can.toDataURL('image/png')};
  })()""")
  assert observed['colored']>500 and observed['frames']>0
  (opt.out/'realdevice-player-decoded-frame.png').write_bytes(base64.b64decode(observed.pop('png').split(',')[1]))
  tell('real_android_decoded_frame_canvas',observed)
  c.js("document.querySelector('#player [data-act=closePlayer]').click();__xp.web='https://guest-fixture.invalid/control.html';__xp.open()")
  r=wait(c,"()=>{const r=experienceState(); return r.status?.includes('播放未确认')?r:null}")
  assert not r['good'] and not r['waiting'] and r['webVisible'] and c.guest_reads
  tell('web_load_unverified',r)
  x,y=c.js("(()=>{const r=document.querySelector('#pframe').getBoundingClientRect();return [r.x+33,r.y+30]})()")
  c.click(x,y)
  assert wait(c,"()=>__xp.guestClicked===true")
  tell('guest_click',True)
 finally:
  try:
   c.js("document.querySelector('#player.open [data-act=closePlayer]')?.click();window.__xp?.undo?.reverse().forEach(f=>f());true")
  finally:
   c.close()
   adb('shell','am','force-stop',qa)
assert pkg_hash(prod)==p_before and pkg_hash(oldqa)==w_before
assert pkg_hash(qa)==opt.apk_hash
assert (adb('shell','settings','get','global','wifi_on'),adb('shell','settings','get','global','mobile_data'))==net_before
tell('packages_and_network_restored',True)
