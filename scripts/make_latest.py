#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""写 latest.json。App 的「检查更新」只读这一个文件。

用法：
  python scripts/make_latest.py --version 2.7.0 --apk apk/LiteFlix-2.7.0.apk \
      --notes "修了什么|改了什么"

notes 里的 | 会转成换行；不传就留空。
"""
import argparse
import datetime
import json
import os


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--version', required=True)
    ap.add_argument('--apk', required=True, help='仓库内相对路径，如 apk/LiteFlix-2.7.0.apk')
    ap.add_argument('--notes', default='')
    ap.add_argument('--out', default='latest.json')
    ap.add_argument('--owner', default='Enoseboy')
    ap.add_argument('--repo', default='liteflix-catalog')
    a = ap.parse_args()

    if not os.path.exists(a.apk):
        raise SystemExit('APK not found: ' + a.apk)
    size = os.path.getsize(a.apk)
    notes = a.notes.replace('|', '\n').strip()
    data = {
        'version': a.version,
        'size': size,
        'url': 'https://raw.githubusercontent.com/%s/%s/main/%s' % (a.owner, a.repo, a.apk),
        'notes': notes,
        'updated': datetime.date.today().isoformat(),
    }
    with open(a.out, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print('latest.json -> %s (%d bytes)' % (data['version'], size))


if __name__ == '__main__':
    main()
