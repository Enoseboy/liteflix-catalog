"""Interactive Chrome mobile viewport check against the real direct player and synthetic media."""
import argparse
from functools import partial
import importlib.util
from pathlib import Path
from time import monotonic
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[3]
spec=importlib.util.spec_from_file_location("a1_fixture",Path(__file__).with_name("playback-failover-resume.py"))
f=importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)

def start(browser,app):
    c=browser.new_context(service_workers='block',has_touch=True,is_mobile=True,
                          viewport={'width':390,'height':844},device_scale_factor=2)
    c.route('**/*',lambda r:r.continue_() if r.request.url.startswith((app+'/',f.CDN+'/')) else r.abort())
    p=c.new_page()
    p.add_init_script("""(() => {
      window.responses={volume:[],brightness:[],orientation:[],immersive:[],events:[]};
      window.LiteFlixNative={
        getVolume:()=>50, setVolume:x=>responses.volume.push(x),
        getBrightness:()=>50, setBrightness:x=>responses.brightness.push(x),
        setOrientation:x=>responses.orientation.push(x),setImmersive:x=>responses.immersive.push(x),
        httpGetText:url=>url==='fixture://sub.srt' ?
          '1\\n00:00:00,000 --> 00:01:30,000\\n合成字幕保持可见\\n' : '!not a fixture'
      };
    })()""")
    p.goto(app+'/index.html')
    p.evaluate("""cdn=>{
      LiteFlixMac.SITES.splice(0,LiteFlixMac.SITES.length,{id:'qa-a',name:'QA-A',api:cdn});
      LiteFlixMac.setApiOverride(cdn+'/catalog');
      LiteFlixLines.order=()=>[];
      localStorage.setItem('liteflix-sub-auto','0');
      for(const ev of ['play','pause']) document.addEventListener(ev,e=>{
        if(e.target.id==='pVideo') responses.events.push(ev);
      },true);
    }""",f.CDN)
    p.locator('#tbSearch').click()
    p.locator('#q').fill(f.TITLE)
    p.locator('#onlineBox button[data-act=online]').click()
    f.state_wait(p,'a',.2,7)
    return c,p

def snap(p):
    return p.evaluate("""() => {
      const w=document.querySelector('#pWrap'), v=document.querySelector('#pVideo');
      const text=w?.querySelector('.dp-tap-prompt'), sub=w?.querySelector('.dp-sub');
      return {paused:v?.paused,time:v?.currentTime,
        visible:w?.classList.contains('dp-chrome-visible'),
        hint:text?.hidden?'':text?.textContent, subtitle:sub?.innerText||'',
        inert:w?.querySelector('.dp-bar')?.inert, stage:!!w,
        events:[...responses.events],volume:responses.volume.length, brightness:responses.brightness.length} }""")

def pos(p,ratio_x=.48,ratio_y=.33):
    stage=p.locator('#pWrap')
    stage.scroll_into_view_if_needed()
    box=stage.bounding_box()
    return tuple(round(x) for x in (box['x']+box['width']*ratio_x,box['y']+box['height']*ratio_y))

def tap(p,device,n=1,ratios=(.45,.33)):
    x,y=pos(p,*ratios)
    for _ in range(n):
        if device=='touch': p.touchscreen.tap(x,y)
        else: p.mouse.click(x,y)

def want(p,expression):
    p.wait_for_function(expression, timeout=5600)

def stats(p,device):
    # Independent cases verify mouse and native touchscreen dispatch send exactly
    # the expected number of media actions despite compatibility click events.
    want(p,"!document.querySelector('#pWrap').classList.contains('dp-chrome-visible')")
    before=snap(p)
    assert before['inert'] and not before['paused'],before
    tap(p,device)
    want(p,"document.querySelector('#pWrap').classList.contains('dp-chrome-visible')")
    assert snap(p)['events']==before['events']
    tap(p,device)
    want(p,"!document.querySelector('#pWrap').classList.contains('dp-chrome-visible')")
    assert snap(p)['events']==before['events']
    tap(p,device,n=2)
    want(p,"document.querySelector('#pVideo').paused")
    paused=snap(p)
    assert paused['visible'] and not paused['inert'] and paused['hint']=='已暂停',paused
    want(p,"document.querySelector('.dp-tap-prompt').hidden")
    assert snap(p)['visible'] and snap(p)['paused'],snap(p)
    p.wait_for_timeout(400)
    tap(p,device,n=2)
    want(p,"!document.querySelector('#pVideo').paused && document.querySelector('.dp-tap-prompt').innerText==='继续播放'")
    assert snap(p)['events'][len(before['events']):]==['pause','play'],snap(p)
    want(p,"!document.querySelector('#pWrap').classList.contains('dp-chrome-visible')")
    f.js_report(device+'_single_double_no_duplicates', {'media_events':['pause','play'],'hint_hides':True,
                                                         'chrome_auto_hide':True})

def gestures(p, previews=None):
    tap(p,'mouse')
    want(p,"document.querySelector('#pWrap').classList.contains('dp-chrome-visible')")
    p.locator('.dp-bar [data-ext=ratio]').click()
    want(p,"!!document.querySelector('.dp-sheet.on')")
    playing=snap(p)
    # Tap the empty top part; closes a menu without hiding/showing controls, or pausing.
    tap(p,'touch',ratios=(.64,.28))
    want(p,"!document.querySelector('.dp-sheet.on')")
    assert snap(p)['events']==playing['events'] and snap(p)['visible'],snap(p)
    p.locator('.dp-bar [data-ext=ratio]').click()
    p.locator('.dp-sheet [data-r=cover]').click()
    assert 'ratio-cover' in p.locator('#pVideo').get_attribute('class')
    p.locator('.dp-bar [data-ext=sub]').click()
    p.once('dialog', lambda d:d.accept('fixture://sub.srt'))
    p.locator('.dp-sheet [data-s=url]').click()
    want(p,"document.querySelector('.dp-sub')?.innerText.includes('合成字幕保持可见')")
    assert not snap(p)['paused']
    if previews: p.locator('#pStage').screenshot(path=str(previews/'01-controls.png'))
    tap(p,'touch')
    want(p,"!document.querySelector('#pWrap').classList.contains('dp-chrome-visible')")
    assert snap(p)['subtitle']=='合成字幕保持可见' and snap(p)['inert'],snap(p)
    if previews:
        want(p,"getComputedStyle(document.querySelector('.dp-bar')).visibility==='hidden'")
        p.locator('#pStage').screenshot(path=str(previews/'02-clean.png'))
    tap(p,'mouse',n=2)
    want(p,"document.querySelector('#pVideo').paused")
    assert snap(p)['subtitle']=='合成字幕保持可见'
    caption=p.locator('.dp-sub').bounding_box()
    hint=p.locator('.dp-tap-prompt').bounding_box()
    assert hint and caption and hint['y']+hint['height'] <= caption['y'], {'hint':hint,'caption':caption}
    if previews:
        want(p,"Number(getComputedStyle(document.querySelector('.dp-bar')).opacity)>=.99")
        p.locator('#pStage').screenshot(path=str(previews/'03-paused.png'))
    want(p,"document.querySelector('.dp-tap-prompt').hidden")
    assert snap(p)['subtitle']=='合成字幕保持可见'
    # Independent bottom play button toggles right away, not after the double-tap delay.
    started=monotonic()
    prev_events=snap(p)['events']
    p.locator('.dp-pp').click()
    p.wait_for_function('(count) => responses.events.length === count + 1 && responses.events.at(-1) === "play"', arg=len(prev_events),timeout=2400)
    assert not snap(p)['paused'] and monotonic()-started<2.4,snap(p)
    # Mouse-set progress slider seek. It never propagates to a surface tap.
    still_playing=snap(p)
    b=p.locator('.dp-track').bounding_box()
    p.mouse.move(b['x']+2,b['y']+b['height']/2)
    p.mouse.down()
    p.mouse.move(b['x']+.36*b['width'],b['y']+b['height']/2,steps=4)
    p.mouse.up()
    want(p,"document.querySelector('#pVideo').currentTime>25")
    assert snap(p)['events']==still_playing['events'],snap(p)
    # Native bridge is a local stub: ensure left/right route to the correct controls.
    for side in (.2,.78):
        x,y=pos(p,side,.30)
        p.mouse.move(x,y);p.mouse.down()
        p.mouse.move(x,y+45,steps=6)
        p.mouse.up()
    assert snap(p)['volume']>0 and snap(p)['brightness']>0 and not snap(p)['paused'],snap(p)
    shortly=snap(p)
    x,y=pos(p,.32,.46)
    p.mouse.move(x,y);p.mouse.down();p.mouse.move(x+62,y,steps=6);p.mouse.up()
    assert snap(p)['time']>shortly['time']+8 and snap(p)['events']==shortly['events'],snap(p)
    f.js_report('subtitle_controls_dialog_drags',{'seeked':snap(p)['time'],'subtitle_kept_when_hidden_and_paused':True,
                  'volume_and_brightness_distinct':True,'no_errant_toggles':True})

def landscape(p):
    if not snap(p)['visible']:
        tap(p,'touch')
        want(p,"document.querySelector('#pWrap').classList.contains('dp-chrome-visible')")
    p.locator('.dp-fs').click()
    assert p.evaluate("responses.orientation.at(-1)")== 'landscape'
    p.set_viewport_size({'width':844,'height':390})
    want(p,"matchMedia('(orientation:landscape)').matches")
    box=p.locator('#pStage').bounding_box()
    assert abs(box['width']-844)<3 and abs(box['height']-390)<3,box
    want(p,"!document.querySelector('#pWrap').classList.contains('dp-chrome-visible')")
    tap(p,'touch',n=2)
    assert snap(p)['paused'] and snap(p)['visible'],snap(p)
    p.locator('.dp-fs').click()
    assert p.evaluate("responses.orientation.at(-1)")== 'portrait'
    p.set_viewport_size({'width':390,'height':844})
    p.locator('.dp-top .icon-back').click()
    assert not snap(p)['stage']
    f.js_report('landscape_portrait_back',{'bridge_calls':['landscape','portrait'],'full_stage':True,'video_closed':True})

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--browser',type=Path,required=True)
    p.add_argument('--media',type=Path,required=True)
    p.add_argument('--previews',type=Path,help='Optional destination for synthetic PNG captures')
    a=p.parse_args()
    if a.previews: a.previews.mkdir(parents=True,exist_ok=True)
    shell,app=f.server(partial(f.Shell,directory=str(ROOT/'app')))
    cdn,f.CDN=f.server(f.handler_for(a.media.resolve()))
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=str(a.browser),headless=True,
                                       args=['--autoplay-policy=no-user-gesture-required'])
            ctx,page=start(browser,app)
            try:
                stats(page,'touch')
                stats(page,'mouse')
                gestures(page,a.previews)
                landscape(page)
            finally:
                ctx.close()
                browser.close()
    finally:
        for srv in shell,cdn:
            srv.shutdown()
            srv.server_close()
if __name__=='__main__':
    main()
