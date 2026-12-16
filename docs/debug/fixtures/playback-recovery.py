"""Run A2 regression against real app HTML and Hls.js; loopback browser fixture only."""
import argparse
from collections import Counter
from functools import partial
import importlib.util
import re
import time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[3]
spec=importlib.util.spec_from_file_location("a1_fixture",Path(__file__).with_name("playback-failover-resume.py"))
f=importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)

def wrapped(media,state,counts):
    base=f.handler_for(media)
    clips=sorted((media/'96').glob('seg*.ts'))
    assert len(clips)>=12
    began=time.monotonic()
    class Handler(base):
        def do_GET(self):
            path=urlsplit(self.path).path
            if state['slow'] and re.fullmatch(r'/[abc]/e1/index\.m3u8',path):
                counts['slow'] += 1
                time.sleep(9)
            if hit:=re.fullmatch(r'/live/([lm])/(index\.m3u8|seg(\d+)\.ts)',path):
                key, name, segment=hit.groups()
                if key=='l':
                    counts['l_404'] += 1
                    state['l_times'].append(time.monotonic())
                    return self.answer(404,'text/plain',b'fixture channel down')
                if segment:
                    return self.answer(200,'video/mp2t',clips[int(segment)%len(clips)].read_bytes())
                head=5+int((time.monotonic()-began)/2)
                counts['m_manifest'] += 1
                lines=['#EXTM3U','#EXT-X-VERSION:3','#EXT-X-TARGETDURATION:2','#EXT-X-MEDIA-SEQUENCE:'+str(head-5)]
                for n in range(head-5,head+1):
                    lines+=['#EXTINF:2.000000,','seg%03d.ts'%n]
                return self.answer(200,'application/vnd.apple.mpegurl', ('\n'.join(lines)+'\n').encode())
            super().do_GET()
    return Handler

def page_for(browser,app,sites):
    context=browser.new_context(service_workers='block',viewport={'width':390,'height':844})
    context.route('**/*',lambda r:r.continue_() if r.request.url.startswith((app+'/',f.CDN+'/')) else r.abort())
    page=context.new_page()
    page.goto(app+'/index.html')
    page.evaluate("""([cdn,sites])=>{
      LiteFlixMac.SITES.splice(0,LiteFlixMac.SITES.length,...sites.map(k=>({id:'qa-'+k,name:'QA-'+k,api:cdn})));
      LiteFlixMac.setApiOverride(cdn+'/catalog');
      LiteFlixLines.order=()=>[];
      LiteFlixLive.list=()=>[
        {name:'DOWN',group:'QA',url:cdn+'/live/l/index.m3u8'},
        {name:'OFFICIAL',group:'QA',page:cdn+'/official-should-not-open'},
        {name:'HEALTHY',group:'QA',url:cdn+'/live/m/index.m3u8'}];
      LiteFlixLive.groups=()=>['QA'];
      localStorage.setItem('liteflix-sub-auto','0');
      window.videoSerial=0;
      window.lastVideo=null;
      new MutationObserver(()=>{ const v=document.querySelector('#pVideo');
        if(v && v!==window.lastVideo) { window.lastVideo=v; ++window.videoSerial; }
      }).observe(document.querySelector('#player'),{subtree:true,childList:true});
    }""", [f.CDN,sites])
    return context,page

def search_start(page):
    page.locator('#tbSearch').click()
    page.locator('#q').fill(f.TITLE)
    page.locator('#onlineBox button[data-act=online]').click()

def vod_offline(browser,app):
    context,page=page_for(browser,app,['a'])
    search_start(page)
    f.state_wait(page,'a',.2,10)
    page.evaluate("document.querySelector('#pVideo').currentTime=19")
    original=f.state_wait(page,'a',19.2,26)
    context.set_offline(True)
    page.evaluate("document.querySelector('#pVideo').currentTime=72")
    page.wait_for_function("document.querySelector('#pMsg')?.textContent.includes('等待重试')", timeout=45000)
    assert page.locator('#player.open').count()==1
    # Use the native browser connectivity change event (no manually injected window online event).
    context.set_offline(False)
    current=f.state_wait(page,'a',original['time']-1.25, original['time']+5,timeout=20)
    assert current['epoch']>original['epoch']
    f.js_report('app_native_online_recovery',{'from':round(original['time'],3),'to':round(current['time'],3),
                 'abandoned_seek':72,'kept_open':True})
    context.close()

def startup_limit(browser,app,state,counts):
    state['slow']=True
    context,page=page_for(browser,app,['a','b','c'])
    search_start(page)
    page.wait_for_function("document.querySelector('#pMsg')?.textContent.includes('等待重试')",timeout=33000)
    assert page.locator('#player.open').count()==1 and counts['slow']==3
    assert page.evaluate('videoSerial')==3
    page.locator('#player [data-act=closePlayer]').first.click()
    page.wait_for_timeout(2400)
    assert counts['slow']==3 and page.locator('#player.open').count()==0
    state['slow']=False
    f.js_report('app_startup_limit_closure',{'attempts':counts['slow'],'timer_cleanup':True})
    context.close()

def live_retry(browser,app,state,counts):
    context,page=page_for(browser,app,['a'])
    page.locator('#tabbar [data-tab=live]').click()
    page.locator('[data-act=live][data-i="0"]').click()
    page.wait_for_function("document.querySelector('#lpWait span')?.textContent.includes('重试当前台')",timeout=16000)
    stale=page.locator('#lvVideo').element_handle()
    observed=[]
    for ms in (2,5,10):
        page.wait_for_function("(s)=>document.querySelector('#lpWait span')?.textContent.includes(s)", arg=f'（{ms} 秒）',timeout=20000)
        assert page.locator('#lpName').inner_text()=='DOWN'
        observed.append(ms)
    page.wait_for_function("""() => document.querySelector('#lpName')?.textContent==='HEALTHY' &&
      document.querySelector('#lpWait')?.hidden && document.querySelector('#lvVideo')?.currentTime > .1""",timeout=20000)
    stale.evaluate("v=>v.dispatchEvent(new Event('error'))")
    assert page.locator('#liveplay.open').count()==1 and page.locator('#lpName').inner_text()=='HEALTHY'
    page.wait_for_timeout(2500)
    assert counts['m_manifest']>=2 and not any('official' in p.url for p in context.pages)
    f.js_report('app_live_same_channel',{'same_channel_delays_seconds':observed,
                  'rolling_playlist_requests':counts['m_manifest'],'page_only_not_opened':True})
    page.locator('#lvVideo').click(force=True)
    page.locator('[data-act=lclose]').click(force=True)
    context.close()

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--browser',type=Path,required=True)
    p.add_argument('--media',type=Path,required=True)
    p.add_argument('--case', choices=['vod','startup','live','all'],default='all')
    a=p.parse_args()
    state={'slow':False,'l_times':[]}
    counts=Counter()
    shell,app=f.server(partial(f.Shell,directory=str(ROOT/'app')))
    cdn,f.CDN=f.server(wrapped(a.media.resolve(),state,counts))
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=str(a.browser),headless=True,
                                       args=['--autoplay-policy=no-user-gesture-required'])
            if a.case in ('all','vod'): vod_offline(browser,app)
            if a.case in ('all','startup'): startup_limit(browser,app,state,counts)
            if a.case in ('all','live'): live_retry(browser,app,state,counts)
            browser.close()
    finally:
        for srv in shell,cdn:
            srv.shutdown()
            srv.server_close()
if __name__=='__main__':
    main()
