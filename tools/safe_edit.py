#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""源码防呆工具：改文件前快照，改完立刻体检。

背景：2026-12-13 有人用
    open(p,'w').write(open(p).read().replace(...))
改版本号，Python 先按写模式把文件截断成 0 字节，再去读同一文件，
结果 MainActivity.java 和 AndroidManifest.xml 双双变成空文件。

用法：
    python tools/safe_edit.py snap            # 快照所有关键源码到 snapshots/
    python tools/safe_edit.py check           # 体检：非空、关键字、JS 语法
    python tools/safe_edit.py fix PATTERN REPL FILE
                                              # 安全替换：写临时文件再原子替换，绝不截断原文件

任何脚本批量改源码前先 snap，改完必须 check 通过再构建。
"""

import io
import os
import re
import shutil
import subprocess
import sys
import time

# CI 的 Windows 运行机把 stdout 当成 cp1252，打印中文会抛 UnicodeEncodeError，
# 体检本身是通过的，却因为一行 print 把整次构建判为失败。
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# 源码根：本机旧布局是 src/，仓库布局是 app/
SRC = next((os.path.join(ROOT, d) for d in ('app', 'src') if os.path.isdir(os.path.join(ROOT, d))),
           os.path.join(ROOT, 'src'))
SNAP = os.path.join(ROOT, 'snapshots')

# 关键文件：被写空就读不出来，必须每样都有底线大小和标志性内容
CRITICAL = {
    'app.js': {'min': 20000, 'need': ['function openPlayer', 'state.online']},
    'mac-source.js': {'min': 8000, 'need': ['searchSites', 'toOnlineHit']},
    'live.js': {'min': 1500, 'need': ['LiteFlixLive', 'live.json']},
    'index.html': {'min': 15000, 'need': ['</html>', 'ol-wrap']},
    'library.js': {'min': 500, 'need': []},
    'remote.js': {'min': 500, 'need': []},
    'settings.js': {'min': 200, 'need': []},
    'health.js': {'min': 500, 'need': []},
    'source-lines.js': {'min': 500, 'need': []},
    'android/AndroidManifest.xml': {'min': 600, 'need': ['android:versionCode', 'android:versionName', 'usesCleartextTraffic']},
    'android/src/app/liteflix/mobile/MainActivity.java': {
        'min': 25000,
        'need': ['@android.webkit.JavascriptInterface', 'appVersion()', 'setSources', 'getVolume', 'setBrightness'],
    },
    'android/build.ps1': {'min': 500, 'need': []},
}

# 语法检查：这些文件必须能被解析器吃下去
SYNTAX = {
    '.js': ['node', '--check'],
}


def _abs(rel):
    return os.path.join(SRC, rel.replace('/', os.sep))


def snap(quiet=False):
    stamp = time.strftime('%Y%m%d-%H%M%S')
    dest = os.path.join(SNAP, stamp)
    os.makedirs(dest, exist_ok=True)
    n = 0
    for rel in CRITICAL:
        p = _abs(rel)
        if os.path.exists(p):
            out = os.path.join(dest, rel.replace('/', os.sep))
            os.makedirs(os.path.dirname(out), exist_ok=True)
            shutil.copy2(p, out)
            n += 1
    # 只保留最近 20 份，别把磁盘堆满
    olds = sorted(d for d in os.listdir(SNAP) if re.match(r'^\d{8}-\d{6}$', d))
    for d in olds[:-20]:
        shutil.rmtree(os.path.join(SNAP, d), ignore_errors=True)
    if not quiet:
        print('快照 %d 个文件 -> snapshots/%s' % (n, stamp))
    return dest


def check(verbose=True):
    bad = []
    for rel, rule in CRITICAL.items():
        p = _abs(rel)
        if not os.path.exists(p):
            bad.append((rel, '文件不存在'))
            continue
        size = os.path.getsize(p)
        if size < rule['min']:
            bad.append((rel, '只有 %d 字节（底线 %d），可能被写空或截断' % (size, rule['min'])))
            continue
        try:
            text = io.open(p, encoding='utf-8', errors='replace').read()
        except Exception as e:  # noqa: BLE001
            bad.append((rel, '打不开：%s' % e))
            continue
        if '\x00' in text:
            bad.append((rel, '含空字节，文件已损坏'))
            continue
        for needle in rule['need']:
            if needle not in text:
                bad.append((rel, '找不到关键字 %r' % needle))
        ext = os.path.splitext(rel)[1]
        if ext in SYNTAX:
            exe = shutil.which(SYNTAX[ext][0])
            if not exe:
                continue  # 没装解释器就不做语法检查，别因此挡住构建
            cmd = [exe] + SYNTAX[ext][1:] + [p]
            try:
                r = subprocess.run(cmd, capture_output=True, text=True)
            except OSError as e:  # noqa: BLE001
                bad.append((rel, '语法检查跑不起来：%s' % e))
                continue
            if r.returncode != 0:
                bad.append((rel, '语法检查失败：%s' % (r.stderr or r.stdout).strip()[:200]))
    if bad:
        print('体检不过，先别构建：')
        for rel, why in bad:
            print('  x %-46s %s' % (rel, why))
        return 1
    if verbose:
        print('体检通过：%d 个关键文件都在，大小和关键字正常' % len(CRITICAL))
    return 0


def fix(pattern, repl, rel):
    """安全替换：读 -> 改 -> 写临时文件 -> 原子替换。全程不截断原文件。"""
    p = _abs(rel)
    if not os.path.exists(p):
        print('没有这个文件：%s' % p)
        return 1
    with io.open(p, encoding='utf-8') as f:
        text = f.read()
    new, count = re.subn(pattern, repl, text)
    if count == 0:
        print('没匹配到，文件没动：%s' % rel)
        return 1
    tmp = p + '.tmp-safe'
    with io.open(tmp, 'w', encoding='utf-8', newline='') as f:
        f.write(new)
    if os.path.getsize(tmp) < 16:
        os.remove(tmp)
        print('新内容太小，放弃写入：%s' % rel)
        return 1
    os.replace(tmp, p)
    print('%s：替换 %d 处，%d -> %d 字节' % (rel, count, len(text.encode('utf-8')), len(new.encode('utf-8'))))
    return 0


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    cmd = argv[1]
    if cmd == 'snap':
        snap(quiet='--quiet' in argv)
        return 0
    if cmd == 'check':
        return check()
    if cmd == 'fix' and len(argv) == 5:
        return fix(argv[2], argv[3], argv[4])
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
