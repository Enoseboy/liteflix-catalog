"""Run packaged isolated Android v272 QA; legacy optional mode covers QA WebView only."""
import argparse
import base64
from collections import Counter
import json
import re
import subprocess
import time
import urllib.request
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import websocket

QA = 'app.liteflix.mobile.experienceqa'
BUNDLED_QA = 'app.liteflix.mobile.v272qa'
PROD = 'app.liteflix.mobile'
WIFI_QA = 'app.liteflix.mobile.wifiqa'
SHELL = 'https://appassets.androidplatform.net'
CDN = 'https://resume-fixture.invalid'
TITLE = '离线合成切线测试剧'
APP = Path(__file__).resolve().parents[3] / 'app'


def evidence(label, fields):
    print(json.dumps({'check': label, 'result': fields}, ensure_ascii=False), flush=True)


class Device:
    def __init__(self, serial, media, bundled=False):
        self.package = BUNDLED_QA if bundled else QA
        self.bundled = bundled
        self.serial = serial
        self.media = media
        self.seq = 0
        self.port = None
        self.ws = None
        self.break_b = False
        self.count = Counter()

    def adb(self, *cmd):
        r = subprocess.run(['adb', '-s', self.serial, *cmd], capture_output=True,
                           encoding='utf8', errors='replace', timeout=12)
        if r.returncode:
            raise RuntimeError('ADB operation failed')
        return r.stdout.strip()

    def app_sha(self, name):
        out = self.adb('shell', 'pm', 'path', name)
        if not re.fullmatch(r'package:/data/app/[a-zA-Z0-9/=_~.-]+/base.apk', out):
            raise RuntimeError('QA package, APK path or coexistence precondition failed')
        return self.adb('shell', 'sha256sum', out[8:]).split()[0]

    def lock_check(self):
        if not re.search(r'\bshowing=false\b', self.adb('shell', 'dumpsys', 'window', 'policy')):
            raise SystemExit('Device locked; stopped before starting or changing any app')

    def open(self):
        self.adb('shell', 'am', 'start', '-W', '-n', self.package + '/.MainActivity')
        deadline = time.monotonic() + 6
        while time.monotonic() < deadline:
            pid = self.adb('shell', 'pidof', self.package)
            if re.fullmatch(r'\d+', pid) and \
                    '@webview_devtools_remote_' + pid in self.adb('shell', 'cat', '/proc/net/unix'):
                break
            time.sleep(.25)
        else:
            raise RuntimeError('Debug listener of isolated QA app is unavailable')
        self.port = self.adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f'http://127.0.0.1:{self.port}/json', timeout=5) as response:
            pages = json.load(response)
        url = next(p['webSocketDebuggerUrl'] for p in pages
                   if p['type'] == 'page' and p.get('url', '').startswith(SHELL + '/index.html'))
        if not re.fullmatch(r'ws://127\.0\.0\.1:' + self.port + r'/devtools/page/[\w.-]+', url):
            raise RuntimeError('Unexpected QA WebView debugger page')
        self.ws = websocket.create_connection(url, suppress_origin=True, timeout=8)
        self.call('Network.enable')
        self.call('Network.setBypassServiceWorker', bypass=True)
        self.call('Network.setCacheDisabled', cacheDisabled=True)
        self.call('Fetch.enable', patterns=[{'urlPattern': '*', 'requestStage': 'Request'}])
        self.call('Page.navigate', url=SHELL + '/index.html?resume-fixture')

    def send(self, method, **params):
        self.seq += 1
        self.ws.send(json.dumps({'id': self.seq, 'method': method, 'params': params}))
        return self.seq

    def deliver(self, request):
        address = urlsplit(request['request']['url'])
        name = address.path.rsplit('/', 1)[-1]
        status, content, mime = 404, b'not a QA fixture', 'text/plain'
        if address.hostname == 'appassets.androidplatform.net' and address.path == '/' + name:
            if self.bundled:
                self.send('Fetch.continueRequest', requestId=request['requestId'])
                self.count['bundled_' + name] += 1
                return
            if name in {'index.html', 'icon.svg', 'manifest.webmanifest', 'sw.js', 'catalog-data.js',
                        'library.js', 'store.js', 'remote.js', 'app.js', 'settings.js',
                        'source-lines.js', 'health.js', 'mac-source.js', 'live.js', 'hls.min.js',
                        'playback-resume.js'}:
                content = (APP / name).read_bytes()
                mime = ('text/javascript' if name.endswith('.js') else 'image/svg+xml' if name.endswith('.svg')
                        else 'text/html' if name.endswith('.html') else 'application/manifest+json')
                status = 200
                self.count['app_' + name] += 1
        elif address.hostname == 'resume-fixture.invalid':
            if m := re.fullmatch(r'/catalog/qa-([ab])/api\.php/provide/vod/', address.path):
                if parse_qs(address.query).get('wd', [''])[0] == TITLE:
                    label = '#'.join(f'第{i}集${CDN}/{m[1]}/e{i}/index.m3u8' for i in (1, 2))
                    vod = dict(vod_id='qa-' + m[1], vod_name=TITLE, vod_year='2026',
                               vod_play_url=label, vod_play_from='fixture')
                    content = json.dumps({'code': 1, 'list': [vod]}, ensure_ascii=False).encode()
                    status, mime = 200, 'application/json'
                    self.count['catalog'] += 1
            elif m := re.fullmatch(r'/([ab])/e([12])/(index\.m3u8|seg(\d{3})\.ts)', address.path):
                if self.break_b and m[1] == 'b' and m[4] and int(m[4]) >= 29:
                    self.count['intentional_segment_404'] += 1
                else:
                    status = 200
                    mime = 'video/mp2t' if m[4] else 'application/vnd.apple.mpegurl'
                    content = (self.media / '96' / m[3]).read_bytes()
                    self.count['media_' + m[1]] += 1
        elif self.bundled and address.hostname == 'raw.githubusercontent.com' and address.path.endswith('/live.json'):
            content = json.dumps({'version':'qa', 'channels':[{'name':'QA 合成台','group':'测试',
              'url':CDN + '/a/e1/index.m3u8'}]}, ensure_ascii=False).encode()
            status, mime = 200, 'application/json'
            self.count['live_catalog'] += 1
        else:
            # Do not let an app boot refresh pull real resources into this QA page.
            self.send('Fetch.failRequest', requestId=request['requestId'], errorReason='BlockedByClient')
            return
        self.send('Fetch.fulfillRequest', requestId=request['requestId'], responseCode=status,
                  responseHeaders=[{'name':'Content-Type','value':mime},
                                   {'name':'Access-Control-Allow-Origin','value':SHELL},
                                   {'name':'Cache-Control','value':'no-store'}],
                  body=base64.b64encode(content).decode('ascii'))

    def call(self, method, **params):
        index = self.send(method, **params)
        while True:
            item = json.loads(self.ws.recv())
            if item.get('method') == 'Fetch.requestPaused':
                self.deliver(item['params'])
            if item.get('id') == index:
                if 'error' in item:
                    raise RuntimeError('QA CDP command failed: ' + method)
                return item.get('result', {})

    def js(self, expression):
        r = self.call('Runtime.evaluate', expression=expression, awaitPromise=True, returnByValue=True)
        if 'exceptionDetails' in r:
            raise RuntimeError('QA page expression failed')
        return r.get('result', {}).get('value')

    def wait(self, expr, seconds=28):
        cap = time.monotonic() + seconds
        while time.monotonic() < cap:
            val = self.js('(' + expr + ')()')
            if val:
                return val
            time.sleep(.15)
        raise AssertionError('QA display condition not met; requests=' + str(dict(self.count)))

    def play(self, site, low, high, seconds=35):
        return self.wait(f"""() => {{
          const s=window.resumeQA();
          return s.source==='qa-{site}'&&s.w===640&&s.h===360&&s.t>={low}&&s.t<={high}&&
                 s.good&&!s.paused&&s.frames>0 ? s : null;
        }}""", seconds)

    def cleanup(self):
        try:
            if self.ws:
                try:
                    self.js("document.querySelector('#player.open [data-act=closePlayer]')?.click();true")
                finally:
                    self.ws.close()
        finally:
            try:
                if self.port:
                    self.adb('forward', '--remove', 'tcp:' + self.port)
            finally:
                self.adb('shell', 'am', 'force-stop', self.package)


def extras(d):
    failed = []

    def expect(name, check):
        try:
            assert check()
            evidence(name, True)
        except (AssertionError, RuntimeError):
            failed.append(name)
            evidence(name, False)

    def subtitle():
        return d.js("""(()=>{
          const original=Object.getOwnPropertyDescriptor(window,'LiteFlixNative');
          const originalPrompt=window.prompt;
          if(!original)return false;
          const sample='1\\n00:00:00,000 --> 00:01:35,000\\nQA 字幕已显示\\n';
          try {
            Object.defineProperty(window,'LiteFlixNative',{value:{httpGetText:()=>sample},configurable:true});
            document.querySelector('.dp-txt[data-ext=sub]').click();
            window.prompt=()=> 'https://resume-fixture.invalid/test.srt';
            document.querySelector('[data-s=url]').click();
            return document.querySelector('.dp-sub')?.textContent==='QA 字幕已显示';
          } finally {
            window.prompt=originalPrompt;
            Object.defineProperty(window,'LiteFlixNative',original);
          }
        })()""")

    def ratio():
        return d.js("""(()=>{
          document.querySelector('.dp-txt[data-ext=ratio]').click();
          const q=document.querySelector('[data-r=cover]');
          if(!q)return false;
          q.click();
          const v=document.querySelector('#pVideo');
          const changed=v.classList.contains('ratio-cover');
          document.querySelector('.dp-txt[data-ext=ratio]').click();
          document.querySelector('[data-r=contain]')?.click();
          return changed;
        })()""")

    expect('synthetic_subtitle_overlaid', subtitle)
    expect('display_ratio_control', ratio)
    d.js("document.querySelector('#player [data-act=closePlayer]').click();true")

    def live():
        d.js("document.querySelector('#tabbar [data-tab=live]').click();true")
        return d.wait("()=>!!document.querySelector('.lv-card[data-act=live]')", 8)

    def offline():
        d.js("document.querySelector('#tabbar [data-tab=me]').click();true")
        return d.js("""(()=>{
          const b=document.querySelector('[data-act=panel][data-p=dl]');
          if(!b)return false;
          b.click();
          const panel=document.querySelector('#panel.open');
          if(!panel || !Array.isArray(JSON.parse(LiteFlixNative.offlineList())))return false;
          return panel.textContent.includes('下载缓存')&&panel.textContent.includes('已下载到手机');
        })()""")

    expect('live_list_visible', live)
    expect('isolated_native_offline_list', offline)
    d.js("document.querySelector('#panel [data-act=closePanel]')?.click();true")
    if failed:
        raise AssertionError('Unverified QA UI checks: ' + ', '.join(failed))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--serial', required=True)
    p.add_argument('--apk-hash', required=True, help='Current independent QA package SHA-256')
    p.add_argument('--media', required=True, type=Path)
    p.add_argument('--bundled', action='store_true', help='Verify v272QA and its packaged assets, without replacing them')
    p.add_argument('--offline-panel-only', action='store_true', help='Quick independent check using actual packaged app and native list')
    a = p.parse_args()
    d = Device(a.serial, a.media, a.bundled)
    d.lock_check()
    packages = tuple(dict.fromkeys((PROD, WIFI_QA, QA, d.package)))
    expected = tuple(d.app_sha(pkg) for pkg in packages)
    if expected[-1] != a.apk_hash:
        raise SystemExit('Isolated QA APK SHA-256 does not match; nothing opened')
    network = lambda: tuple(d.adb('shell', 'settings', 'get', 'global', n) for n in ('wifi_on', 'mobile_data'))
    net_before = network()
    if a.offline_panel_only:
        if not a.bundled:
            raise SystemExit('Select --bundled for native offline panel verification')
        try:
            d.open()
            d.wait("()=>!!window.LiteFlixResume&&!!document.querySelector('#tabbar [data-tab=me]')")
            d.js("document.querySelector('#tabbar [data-tab=me]').click();true")
            result = d.js("""(()=>{
              if(!Array.isArray(JSON.parse(LiteFlixNative.offlineList())))return false;
              const b=document.querySelector('[data-act=panel][data-p=dl]');
              if(!b)return false;
              b.click();
              const panel=document.querySelector('#panel.open');
              return !!panel && panel.textContent.includes('下载缓存')&&panel.textContent.includes('已下载到手机');
            })()""")
            assert result
            evidence('isolated_native_offline_list', True)
        finally:
            d.cleanup()
        assert expected == tuple(d.app_sha(pkg) for pkg in packages)
        assert network() == net_before
        evidence('isolated_and_production_APKs_network_unchanged', True)
        return
    try:
        d.open()
        d.wait("""()=>!!window.LiteFlixResume&&!!window.LiteFlixMac&&!!document.querySelector('#tbSearch')""")
        expected_version = '2.7.2-a1qa' if a.bundled else '2.7.1-expqa'
        assert d.js('location.origin') == SHELL and d.js('LiteFlixNative.appVersion()') == expected_version
        if a.bundled:
            assert d.wait("()=>!!document.querySelector('[data-act=open]')",8)
            d.js("document.querySelector('[data-act=open]').click();true")
            assert d.wait("()=>!!document.querySelector('#detail.open [data-act=closeDetail]')",8)
            d.js("document.querySelector('#detail [data-act=closeDetail]').click();true")
            evidence('home_and_catalog_detail_visible',True)
        evidence('version_and_asset_origin', {'version':expected_version,'packaged':a.bundled})
        d.js("""(()=>{
          const m=LiteFlixMac;
          const cdn='https://resume-fixture.invalid';
          m.SITES.splice(0,m.SITES.length,...['a','b'].map(k=>({id:'qa-'+k,name:'QA-'+k,api:cdn})));
          m.setApiOverride(cdn+'/catalog');
          LiteFlixLines.order=()=>[];
          LiteFlixHealth.probeAll=async()=>({});
          localStorage.setItem('liteflix-sub-auto','0');
          window.oldVideo=[];
          new MutationObserver(()=>{
            const v=document.querySelector('#pVideo');
            if(v && !window.oldVideo.includes(v))window.oldVideo.push(v);
          }).observe(document.querySelector('#player'),{childList:true,subtree:true});
          window.resumeQA=()=>{const v=document.querySelector('#pVideo'); return v ? {
            source:document.querySelector('#psrc .line.on')?.dataset.id, t:v.currentTime,
            w:v.videoWidth,h:v.videoHeight,paused:v.paused,
            frames:v.getVideoPlaybackQuality()?.totalVideoFrames||0,
            good:!!document.querySelector('#pStatus.ok')} : {};};
          document.querySelector('#tbSearch').click();
          const input=document.querySelector('#q');
          input.value='离线合成切线测试剧';input.dispatchEvent(new Event('input',{bubbles:true}));
          document.querySelector('#q')?.blur();return true;
        })()""")
        d.wait("()=>!!document.querySelector('#onlineBox [data-act=online]')")
        d.js("document.querySelector('#onlineBox [data-act=online]').click();true")
        d.play('a', .2, 9)
        d.js("document.querySelector('#pVideo').currentTime=18")
        a1 = d.play('a', 18.5, 30)
        d.js("document.querySelector('[data-act=src][data-id=qa-b]').click();true")
        b = d.play('b', a1['t'] - 1.25, a1['t'] + 6)
        evidence('manual_resume', {'from': a1, 'to': b})
        d.js("(()=>{const v=window.oldVideo[0]; for(const e of ['error','playing','seeked','timeupdate','ended']) v.dispatchEvent(new Event(e));return true})()")
        stale = d.play('b', a1['t'] - 1.25, a1['t'] + 8)
        evidence('stale_events_kept_selected_line', stale['source'])
        d.break_b = True
        b1 = d.play('b', 20.5, 33)
        d.js("document.querySelector('#pVideo').currentTime=72;true")
        a2 = d.play('a', b1['t'] - 1.25, b1['t'] + 13, seconds=45)
        assert d.count['intentional_segment_404'] > 0
        evidence('segment_404_resume', {'from': b1, 'rejected_seek': 72, 'to': a2})
        if a.bundled:
            # Android's WebViewAssetLoader may load package assets before CDP Fetch interception.
            # In bundled mode we never fulfill any app-origin script. Verify the actual page's
            # loaded script elements together with the signed APK hash and runtime module above.
            assert d.js("""(()=>['app.js','playback-resume.js'].every(name=>
              [...document.scripts].some(s=>s.src===location.origin+'/'+name)))()""")
            evidence('bundled_asset_loader_verified', True)
            extras(d)
        evidence('fixture_request_summary', dict(d.count))
    finally:
        d.cleanup()
    assert expected == tuple(d.app_sha(pkg) for pkg in packages)
    assert network() == net_before
    evidence('isolated_and_production_APKs_network_unchanged', True)


if __name__ == '__main__':
    main()
