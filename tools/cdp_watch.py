# -*- coding: utf-8 -*-
"""跑一段 JS，同时把页面 console 和未捕获异常抓回来（真机排错用）。"""
import json, sys, time, websocket
from cdp import page_ws


def watch(expr, secs=12, port=9333):
    ws = websocket.create_connection(page_ws(port), timeout=secs + 20, suppress_origin=True)
    try:
        ws.send(json.dumps({'id': 1, 'method': 'Runtime.enable'}))
        ws.send(json.dumps({'id': 2, 'method': 'Runtime.evaluate', 'params': {
            'expression': expr, 'returnByValue': True, 'awaitPromise': True}}))
        end = time.time() + secs
        out = []
        while time.time() < end:
            ws.settimeout(1)
            try:
                msg = json.loads(ws.recv())
            except Exception:
                continue
            m = msg.get('method')
            if m == 'Runtime.consoleAPICalled':
                args = [str(a.get('value', a.get('description', ''))) for a in msg['params'].get('args', [])]
                out.append('[console.%s] %s' % (msg['params'].get('type'), ' '.join(args)[:300]))
            elif m == 'Runtime.exceptionThrown':
                d = msg['params'].get('exceptionDetails', {})
                out.append('[exception] %s' % str(d.get('exception', d.get('text')))[:300])
        return out
    finally:
        ws.close()


if __name__ == '__main__':
    expr = sys.argv[1] if len(sys.argv) > 1 else '1'
    secs = int(sys.argv[2]) if len(sys.argv) > 2 else 12
    for line in watch(expr, secs):
        print(line)
