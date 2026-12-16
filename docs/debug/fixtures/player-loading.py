"""LiteFlix headless UI fixture. All media events/resolvers are synthetic; no external hosts are contacted."""
import argparse, subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[3]
args_parser=argparse.ArgumentParser(description=__doc__)
args_parser.add_argument('--browser',help='Optional Chromium-family executable. Defaults to Playwright Chromium.')
args_parser.add_argument('--out',type=Path,default=Path(tempfile.gettempdir())/'liteflix-player-loading')
options=args_parser.parse_args()
OUT=options.out
OUT.mkdir(parents=True,exist_ok=True)
BASE='http://127.0.0.1:49181'
OLD='c8157e01e29c60507ae47a37e750ced29e57618b'
base_files={n: subprocess.check_output(['git','show',OLD+':app/'+n],cwd=ROOT) for n in ('index.html','app.js','sw.js')}
GUEST='http://127.0.0.1:49182/player.html'
INIT="""(()=>{
window.__mode='hold';window.__playRequests=0;
Object.defineProperty(HTMLMediaElement.prototype,'paused',{configurable:true,get(){return this.dataset.qaPlaying!=='true'}});
Object.defineProperty(HTMLMediaElement.prototype,'readyState',{configurable:true,get(){return this.dataset.qaPlaying==='true'?4:0}});
Object.defineProperty(HTMLMediaElement.prototype,'currentTime',{configurable:true,get(){return Number(this.dataset.qaTime||0)},set(x){this.dataset.qaTime=String(x)}});
Object.defineProperty(HTMLVideoElement.prototype,'videoWidth',{configurable:true,get(){return this.dataset.qaPlaying==='true'?640:0}});
Object.defineProperty(HTMLVideoElement.prototype,'videoHeight',{configurable:true,get(){return this.dataset.qaPlaying==='true'?360:0}});
HTMLMediaElement.prototype.play=function(){
  window.__playRequests++;
  if(window.__mode==='hold')return new Promise(()=>{});
  if(window.__mode==='block')return Promise.reject(new DOMException('QA synthetic policy','NotAllowedError'));
  if(window.__mode==='mediafail')return Promise.reject(new DOMException('QA synthetic invalid stream','NotSupportedError'));
  this.dataset.qaPlaying='true';
  queueMicrotask(()=>{this.dispatchEvent(new Event('playing'));this.dataset.qaTime='0.25';this.dispatchEvent(new Event('timeupdate'));});
  return Promise.resolve();
};
HTMLMediaElement.prototype.pause=function(){this.dataset.qaPlaying='false'};
HTMLMediaElement.prototype.load=function(){};
})();"""
FAKE="""async ()=>{
const wait=()=>new Promise(r=>setTimeout(r,0));
for(let i=0;i<30&&!window.LiteFlixLibrary?.available();i++)await wait();
const C=window.__case={listeners:{},testKey:'__player_ux_qa__',manifest:()=>C.listeners.MANIFEST_PARSED?.(),failure:()=>C.listeners.ERROR?.('',{fatal:true,type:'networkError'})};
class FakeHls {
  static isSupported(){return true}
  static Events={MANIFEST_PARSED:'MANIFEST_PARSED',LEVEL_LOADED:'LEVEL_LOADED',LEVEL_SWITCHED:'LEVEL_SWITCHED',ERROR:'ERROR'}
  static ErrorTypes={MEDIA_ERROR:'mediaError'}
  constructor(){this.levels=[];C.listeners={}}
  on(e,fn){C.listeners[e]=fn}
  attachMedia(v){C.video=v}
  loadSource(url){C.url=url}
  destroy(){C.destroyed=true}
}
window.Hls=FakeHls;
const L=LiteFlixLibrary,M=LiteFlixMac,you={key:C.testKey,name:'本地播放样例',title:'本地播放样例',year:2026,online:true,type:'movie'};
const byId=L.byId;L.byId=(id)=>id===C.testKey?you:byId(id);
const history=LiteFlixStore.addHistory;LiteFlixStore.addHistory=(id,...a)=>id===C.testKey?null:history(id,...a);
const s=M.SITES[0], r={site:s,url:'https://fixture.invalid/playlist.m3u8',label:'合成片段'};
M.resolve=async()=>{M.resolveCalled=true;return C.pending?new Promise(()=>{}):{primary:r,all:[r]}};
M.resolveOn=async()=>null;
LiteFlixLines.order=()=>C.guest?[{id:'fixture',label:'本地网页'}]:[];
LiteFlixLines.urlFor=()=>C.guest||'';
LiteFlixHealth.firstUsable=()=>null;
LiteFlixHealth.probeAll=async()=>({});
localStorage.setItem('liteflix-sub-auto','0');
C.open=async ()=>{const b=document.createElement('button');b.dataset.act='play';b.dataset.key=C.testKey;document.body.append(b);b.click();b.remove();await wait();await wait();};
}"""
def route_req(rt,old=False):
 u=rt.request.url
 if u.startswith(BASE+'/'):
  rel=u.split('?')[0][len(BASE)+1:] or 'index.html'
  attrs={'html':'text/html;charset=utf-8','js':'application/javascript;charset=utf-8','json':'application/json','svg':'image/svg+xml'}
  if rel in base_files and old:
   return rt.fulfill(status=200,content_type=attrs[rel.split('.')[-1]],body=base_files[rel])
  file=(ROOT/'app'/rel).resolve()
  if file.is_relative_to(ROOT/'app') and file.is_file():
   return rt.fulfill(status=200,content_type=attrs.get(rel.split('.')[-1],'application/octet-stream'),path=file)
  return rt.fulfill(status=404,body='')
 if u==GUEST:
  return rt.fulfill(status=200,content_type='text/html',body='<style>html{background:#292a36;color:white}</style><button id="guest">Guest play</button><script>guest.onclick=()=>guest.textContent="Clicked";</script>')
 return rt.abort()
def details(page, selector):
 return page.locator(selector).evaluate("""e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {width:r.width,height:r.height,bg:s.backgroundColor,pointer:s.pointerEvents,outline:s.outlineStyle,color:s.color}}""")
def shell(browser,width,height,old=False):
 c=browser.new_context(viewport={'width':width,'height':height},locale='zh-CN',service_workers='block')
 c.route('**/*',lambda r:route_req(r,old))
 c.add_init_script(INIT)
 p=c.new_page()
 p.goto(BASE+'/index.html')
 p.wait_for_selector('[data-tab=me]',state='attached',timeout=4000)
 p.evaluate(FAKE)
 return c,p
with sync_playwright() as pl:
 browser=pl.chromium.launch(executable_path=options.browser,headless=True,args=['--disable-background-networking','--no-first-run'])
 old, p=shell(browser,390,844,True)
 p.evaluate("async()=>{await __case.open();__mode='block';__case.manifest()}")
 p.locator('.dp-kick').wait_for(timeout=5500)
 print('BEFORE',details(p,'.dp-kick'),details(p,'.dp-kick svg'))
 p.locator('#pStage').screenshot(path=OUT/'before-manual-390.png')
 old.close()
 for width,height in [(320,740),(390,844),(844,390)]:
  c,p=shell(browser,width,height)
  p.evaluate("async()=>{__case.pending=true;await __case.open()}")
  wait=p.locator('#pWait')
  wait.wait_for(state='visible')
  assert wait.inner_text()=='正在连接片源' and details(p,'#pWait')['pointer']=='none'
  if width==390:p.locator('#pStage').screenshot(path=OUT/'after-resolving-390.png')
  p.evaluate("async()=>{__case.pending=false;await __case.open()}")
  assert wait.inner_text()=='正在加载画面'
  poster=p.locator('#pVideo').get_attribute('poster')
  assert '%230b0b10' in poster
  p.evaluate("()=>{__mode='mediafail';__case.manifest()}")
  p.wait_for_timeout(100)
  assert wait.is_visible() and p.locator('.dp-kick').count()==0 and '播放中' not in p.locator('#pMsg').inner_text()
  p.evaluate("()=>{__mode='block';__case.manifest()}")
  b=p.get_by_role('button',name='播放',exact=True)
  b.wait_for(state='visible',timeout=1500)
  assert not wait.is_visible()
  size=details(p,'.dp-kick')
  assert size['width']<130 and size['height']>=44 and size['height']<66 and details(p,'.dp-kick svg')['width']==18
  assert p.locator('.dp-bar').is_visible()
  if width==390:p.locator('#pStage').screenshot(path=OUT/'after-manual-390.png')
  b.focus()
  assert b.evaluate("e=>e.matches(':focus-visible')") and details(p,'.dp-kick')['outline']=='solid'
  p.evaluate("()=>{__mode='play'}")
  b.press('Enter')
  b.wait_for(state='detached')
  assert not wait.is_visible() and '播放中' in p.locator('#pMsg').inner_text()
  print('AFTER',width,height,size,'phase=hide-error, manual-button, keyboard-start, playing-cleanup')
  c.close()
 c,p=shell(browser,390,844)
 p.evaluate("async()=>{await __case.open();__mode='block';__case.manifest()}")
 p.locator('.dp-kick').wait_for()
 p.evaluate("()=>{__case.failure()}")
 p.wait_for_function("document.querySelector('#pStatus').classList.contains('fail')")
 assert not p.locator('#pWait').is_visible() and p.locator('.dp-kick').count()==0
 print('HLS FAILURE',p.locator('#pMsg').inner_text())
 c.close()
 c,p=shell(browser,390,844)
 p.evaluate("async url=>{__case.pending=true;__case.guest=url;await __case.open();document.querySelector('#plines [data-act=line]').click()}",GUEST)
 frame=p.frame_locator('#pframe')
 frame.get_by_role('button',name='Guest play').click(timeout=3500)
 assert '网页已打开，播放未确认' in p.locator('#pMsg').inner_text() and not p.locator('#pWait').is_visible()
 assert frame.get_by_role('button',name='Clicked').is_visible()
 if p.locator('#pframe').is_visible():p.locator('#pStage').screenshot(path=OUT/'after-guest-390.png')
 p.keyboard.press('Escape')
 print('CROSS-ORIGIN FRAME','Guest button received real click; only webpage open acknowledged')
 c.close()
 browser.close()
