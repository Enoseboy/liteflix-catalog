"""Loopback-only, two-origin Chromium regression for app's actual HLS playback path."""
import argparse
import json
import re
import threading
import time
from collections import Counter
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

TITLE = "离线合成切线测试剧"
ROOT = Path(__file__).resolve().parents[3]
DATA = {"bad_b": False, "delayed_d": False, "slow_a": False, "requests": Counter()}
CDN = ""


class Shell(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def handler_for(media):
    class Fixture(Shell):
        def do_GET(self):
            u = urlsplit(self.path)
            if match := re.fullmatch(r'/catalog/qa-([abcd])/api\.php/provide/vod/', u.path):
                source = match[1]
                DATA["requests"]["cms_" + source] += 1
                wd = parse_qs(u.query).get('wd', [''])[0]
                item = {'vod_id': 'qa-' + source, 'vod_name': TITLE, 'vod_year': '2026',
                        'vod_play_from': 'fixture',
                        'vod_play_url': '#'.join(f'第{i}集${CDN}/{source}/e{i}/index.m3u8'
                                                 for i in (1, 2))}
                if source == 'd' and DATA["delayed_d"]:
                    time.sleep(1.25)
                rows = [item] if wd == TITLE and (source != 'd' or DATA["delayed_d"]) else []
                self.answer(200, 'application/json', json.dumps({'code': 1, 'list': rows},
                                                                ensure_ascii=False).encode())
            elif match := re.fullmatch(r'/([abcd])/e([12])/(index\.m3u8|seg(\d{3})\.ts)', u.path):
                source, episode, name, ordinal = match.groups()
                DATA["requests"][f'media_{source}_e{episode}'] += 1
                if source == 'b' and DATA["bad_b"] and ordinal and int(ordinal) >= 29:
                    DATA["requests"]["bad_404"] += 1
                    self.answer(404, 'text/plain', b'Intentional missing segment')
                    return
                if source == 'a' and DATA["slow_a"] and ordinal and int(ordinal) >= 6:
                    DATA["requests"]["slow_segment"] += 1
                    time.sleep(13)
                folder = media / ('32' if source == 'c' else '96')
                self.answer(200, 'application/vnd.apple.mpegurl' if not ordinal else 'video/mp2t',
                            (folder / name).read_bytes())
            else:
                self.answer(404, 'text/plain', b'not a fixture endpoint')

        def answer(self, status, mime, data):
            self.send_response(status)
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            try:
                self.wfile.write(data)
            except (ConnectionError, OSError):
                pass
    return Fixture


def server(handler):
    obj = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=obj.serve_forever, daemon=True).start()
    return obj, f'http://127.0.0.1:{obj.server_port}'


def js_report(kind, data):
    print(json.dumps({'check':kind, 'result':data}, ensure_ascii=False), flush=True)


def snap(page):
    return page.evaluate("""() => {
        const v=document.querySelector('#pVideo'), cap=document.querySelector('#pStatus');
        return {source:document.querySelector('#psrc .line.on')?.dataset.id || '',
          time:v?.currentTime ?? -1, duration:v?.duration ?? -1,
          status:document.querySelector('#pMsg')?.textContent || '',
          width:v?.videoWidth || 0, paused:v?.paused ?? true, epoch:window.videoSerial || 0,
          ok:cap?.classList.contains('ok') || false};
    }""")


def state_wait(page, id, low, hi, timeout=22, label=""):
    stop = time.monotonic() + timeout
    last = None
    while time.monotonic() < stop:
        last = snap(page)
        if (last["source"] == 'qa-' + id and low <= last["time"] <= hi and
                last["width"] == 640 and last["ok"] and not last["paused"] and label in last["status"]):
            return last
        page.wait_for_timeout(100)
    raise AssertionError({'expected': [id, low, hi, label], 'got': last, 'requests': DATA["requests"]})


def open_test(browser, app):
    context = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844})
    context.route('**/*', lambda r: r.continue_() if r.request.url.startswith((app+'/', CDN+'/')) else r.abort())
    page = context.new_page()
    page.goto(app + '/index.html', wait_until='load')
    page.evaluate("""cdn => {
      const m=LiteFlixMac;
      const own=['a','b','c','d'].map(k=>({id:'qa-'+k,name:'QA-'+k,api:cdn}));
      m.SITES.splice(0,m.SITES.length,...own); m.setApiOverride(cdn+'/catalog');
      LiteFlixLines.order=()=>[];
      LiteFlixHealth.probeAll=async()=>({});
      localStorage.setItem('liteflix-sub-auto','0');
      window.videoSerial=0;
      window.oldVideos=[];
      new MutationObserver(()=>{
        const v=document.querySelector('#pVideo');
        if(v && !window.oldVideos.includes(v)){window.oldVideos.push(v);window.videoSerial++;}
      }).observe(document.querySelector('#player'),{subtree:true,childList:true});
    }""", CDN)
    page.locator('#tbSearch').click()
    page.locator('#q').fill(TITLE)
    page.locator('#onlineBox button[data-act=online]').click()
    return context, page


def app_run(browser, app, screenshot):
    context, page = open_test(browser, app)
    start = state_wait(page, 'a', .2, 5)
    assert start["duration"] > 90
    page.evaluate("document.querySelector('#pVideo').currentTime=18")
    a = state_wait(page, 'a', 18.5, 28)
    page.locator('[data-act=src][data-id=qa-b]').click()
    b = state_wait(page, 'b', a['time'] - 1.25, a['time'] + 5)
    assert b["epoch"] > a["epoch"]
    js_report('manual_keeps_position', {'from': round(a["time"],3), 'to': round(b["time"],3)})

    # Old video and callback events are now detached. They may not arm another failover.
    page.evaluate("""() => {
      const stale=window.oldVideos[0];
      for(const type of ['error','seeked','timeupdate','playing','ended']) stale.dispatchEvent(new Event(type));
    }""")
    b = state_wait(page, 'b', b['time'], b['time'] + 6)
    js_report('stale_media_events_ignored', b['source'])

    # Request an unbuffered region whose first segment cannot load. Resume at the last
    # decoded point, not the raw requested seek to an unplayed region.
    DATA['bad_b'] = True
    before = state_wait(page, 'b', 20.5, 32)
    page.evaluate("document.querySelector('#pVideo').currentTime=72")
    a2 = state_wait(page, 'a', before['time'] - 1.25, before['time'] + 13, timeout=35)
    assert DATA["requests"]["bad_404"] and a2['epoch'] > b['epoch']
    js_report('real_segment_404_then_resume', {'from':round(before["time"],3),
              'attempted_unplayed_seek':72, 'fallback':round(a2["time"],3),
              'failed_segment_requests':DATA["requests"]["bad_404"]})
    if screenshot:
        page.locator('#pStage').screenshot(path=str(screenshot))

    page.locator('[data-act=src][data-id=qa-c]').click()
    short = state_wait(page, 'c', .2, 7)
    assert 31.9 <= short["duration"] <= 32.1
    js_report('shorter_cut_starts_at_zero', {'from':round(a2["time"],3),
              'new_time':round(short["time"],3), 'duration':short["duration"]})

    DATA["delayed_d"] = True
    page.locator('[data-act=src][data-id=qa-d]').click()
    page.locator('[data-act=pep][data-n="2"]').click()
    e2 = state_wait(page, 'c', .2, 7, label='第2集')
    page.wait_for_timeout(1450)
    assert snap(page)["source"] == 'qa-c' and '第2集' in snap(page)["status"]
    assert DATA["requests"]["media_d_e1"] == 0 and DATA["requests"]["media_c_e2"] > 0
    js_report('new_episode_and_async_source_reply', {'new_time':round(e2["time"],3),
              'obsolete_media_requests':DATA["requests"]["media_d_e1"], 'source':e2['source']})
    js_report('fixture_request_summary', dict(DATA["requests"]))
    context.close()


def natural_stall(browser, app):
    DATA["slow_a"] = True
    DATA["bad_b"] = DATA["delayed_d"] = False
    context, page = open_test(browser, app)
    state_wait(page, 'a', .3, 7)
    a = state_wait(page, 'a', 10.2, 12.1, timeout=20)
    b = state_wait(page, 'b', 10, 17, timeout=27)
    assert DATA["requests"]["slow_segment"] > 0
    js_report('real_slow_buffer_fails_over_around_checkpoint',
              {'on_a_after':round(a["time"],3), 'on_b':round(b["time"],3),
               'elapsed_during_delay':13, 'delayed_segment_requests':DATA["requests"]["slow_segment"]})
    context.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--browser', type=Path, required=True)
    p.add_argument('--media', type=Path, required=True, help='Directory of FFmpeg fixtures 96/ and 32/')
    p.add_argument('--screenshot', type=Path)
    a = p.parse_args()
    global CDN
    shell, app = server(partial(Shell, directory=str(ROOT / 'app')))
    cdn, CDN = server(handler_for(a.media.resolve()))
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=str(a.browser), headless=True,
                                          args=['--autoplay-policy=no-user-gesture-required'])
            try:
                app_run(browser, app, a.screenshot)
                natural_stall(browser, app)
            finally:
                browser.close()
    finally:
        shell.shutdown()
        cdn.shutdown()
        shell.server_close()
        cdn.server_close()


if __name__ == '__main__':
    main()
