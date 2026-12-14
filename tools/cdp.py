# -*- coding: utf-8 -*-
"""通过 adb 的 WebView 调试端口，在真机页面里执行 JS（跑 e2e 测试用）。"""
import json, subprocess, sys, urllib.request, websocket

def page_ws(port=9333):
    with urllib.request.urlopen('http://127.0.0.1:%d/json' % port, timeout=5) as r:
        pages = json.loads(r.read().decode())
    for p in pages:
        if p.get('type') == 'page' and 'liteflix' in (p.get('url') or '').lower():
            return p['webSocketDebuggerUrl']
    return pages[0]['webSocketDebuggerUrl']

def run(expr, port=9333, await_promise=True):
    ws = websocket.create_connection(page_ws(port), timeout=90, suppress_origin=True)
    try:
        ws.send(json.dumps({'id': 1, 'method': 'Runtime.evaluate', 'params': {
            'expression': expr, 'returnByValue': True, 'awaitPromise': await_promise}}))
        while True:
            msg = json.loads(ws.recv())
            if msg.get('id') == 1:
                res = msg.get('result', {})
                if 'exceptionDetails' in res:
                    return {'error': res['exceptionDetails'].get('text'),
                            'detail': str(res['exceptionDetails'])[:300]}
                return res.get('result', {}).get('value')
    finally:
        ws.close()

if __name__ == '__main__':
    print(json.dumps(run(sys.argv[1]), ensure_ascii=False))
