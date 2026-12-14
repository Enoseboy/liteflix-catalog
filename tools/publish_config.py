#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
publish_config.py — 把片库打成「热更新」要的两份文件

  publish/config.json   小配置，APP 每次启动只拉它
  publish/catalog.json  整份片库，版本变了才下载

用法：
  python publish_config.py --base https://example.com/liteflix
  python publish_config.py --base https://example.com/liteflix --app 1.9.1
"""
import argparse
import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'src')
OUT = os.path.join(HERE, '..', 'publish')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', required=True, help='catalog.json 所在的公开目录，例如 https://host/liteflix')
    ap.add_argument('--app', default='1.9.0', help='当前 APP 版本号')
    ap.add_argument('--apk', default='', help='可选：APK 下载地址')
    ap.add_argument('--notice', default='', help='可选：APP 里显示的公告')
    args = ap.parse_args()

    cat_path = os.path.join(SRC, 'catalog.json')
    if not os.path.exists(cat_path):
        sys.exit('缺少 src/catalog.json，先跑 harvest_tmdb.py --json-out src/catalog.json')
    with open(cat_path, encoding='utf-8') as f:
        catalog = json.load(f)

    os.makedirs(OUT, exist_ok=True)
    shutil.copyfile(cat_path, os.path.join(OUT, 'catalog.json'))

    base = args.base.rstrip('/')
    config = {
        'catalogVersion': catalog.get('version', ''),
        'catalogUrl': base + '/catalog.json',
        'app': {'version': args.app, 'url': args.apk, 'notes': ''},
        'notice': args.notice,
    }
    with open(os.path.join(OUT, 'config.json'), 'w', encoding='utf-8') as f:
        json.dump(config, f, ensure_ascii=False, indent=2)

    size = os.path.getsize(os.path.join(OUT, 'catalog.json')) / 1024
    print('片库版本 %s，%d 部，%.0f KB' % (catalog.get('version'), len(catalog.get('items', {})), size))
    print('配置：%s' % os.path.join(OUT, 'config.json'))
    print('片库：%s' % os.path.join(OUT, 'catalog.json'))


if __name__ == '__main__':
    main()
