import ssl, json, urllib.request, urllib.parse, sys
CTX = ssl.create_default_context(); CTX.check_hostname=False; CTX.verify_mode=ssl.CERT_NONE
UA = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36"

def get(url, origin="https://liteflix.local"):
    op = urllib.request.build_opener(urllib.request.HTTPSHandler(context=CTX))
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Origin": origin, "Referer": "https://liteflix.local/"})
    try:
        with op.open(req, timeout=12) as r:
            body = r.read()
            return r.status, dict(r.headers), body
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), b""
    except Exception as e:
        return 0, {}, str(e).encode()

def check(name, m3u8):
    print(f"\n=== {name} ===")
    print("master:", m3u8[:90])
    st, hd, body = get(m3u8)
    acao = hd.get("Access-Control-Allow-Origin", "-")
    print(f"  master status={st} acao={acao} bytes={len(body)}")
    if st != 200: return
    text = body.decode("utf-8", "ignore")
    if "#EXT-X-STREAM-INF" in text:
        # 取第一个变体
        lines = [l.strip() for l in text.splitlines() if l.strip()]
        variant = None
        for i, l in enumerate(lines):
            if l.startswith("#EXT-X-STREAM-INF"):
                variant = urllib.parse.urljoin(m3u8, lines[i+1]); break
        print("  variant:", variant[:90])
        st2, hd2, body2 = get(variant)
        print(f"  variant status={st2} acao={hd2.get('Access-Control-Allow-Origin','-')} bytes={len(body2)}")
        if st2 != 200: return
        text = body2.decode("utf-8", "ignore")
        base = variant
    base = m3u8 if 'variant' not in dir() or not variant else variant
    seg = next((urllib.parse.urljoin(base, l.strip()) for l in text.splitlines()
                if l.strip() and not l.startswith("#")), None)
    print("  seg:", (seg or "")[:90])
    if seg:
        st3, hd3, body3 = get(seg)
        print(f"  seg status={st3} acao={hd3.get('Access-Control-Allow-Origin','-')} bytes={len(body3)} "
              f"type={hd3.get('Content-Type','-')}")
        print(f"  seg 真数据: {body3[:4] == b'\\x47\\x40\\x11\\x10'} (TS sync)")

if __name__ == "__main__":
    d = json.load(open("tools/maccms_probe2.json", encoding="utf-8"))
    for k in sys.argv[1:]:
        for name, v in d.items():
            if k in name and v.get("sample"):
                check(name, v["sample"])
