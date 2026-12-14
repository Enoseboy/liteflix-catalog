#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把一个新版本推到 GitHub 仓库，客户端就能「检查更新」看到它。

用法（令牌从保存的位置读，不写进命令行）：
  GITHUB_TOKEN="$(cat '<密钥文件路径>')" python tools/publish_update.py \
      --version 2.0.4 --apk src/dist/LiteFlix-Android-v2.0.4-TEST.apk \
      --notes "修了什么；一行一条"

做的事：
  1. 上传 APK 到 apk/LiteFlix-<版本>.apk（同名覆盖）
  2. 写 latest.json（版本、大小、下载地址、更新说明）
客户端读 latest.json，比较版本，点一下就下载安装。
"""
import argparse, base64, json, os, sys, urllib.error, urllib.request

OWNER = 'Enoseboy'
REPO = 'liteflix-catalog'
BRANCH = 'main'
API = 'https://api.github.com'
RAW = 'https://raw.githubusercontent.com/%s/%s/%s/' % (OWNER, REPO, BRANCH)


def call(method, path, token, payload=None):
    url = API + path
    data = None if payload is None else json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(url, data=data, method=method, headers={
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'LiteFlix-release-bot',
        'Content-Type': 'application/json',
    })
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8', 'ignore')[:300]
        raise SystemExit('GitHub %s %s 失败: %s %s' % (method, path, e.code, body))


def existing_sha(path, token):
    try:
        r = call('GET', '/repos/%s/%s/contents/%s?ref=%s' % (OWNER, REPO, path, BRANCH), token)
        return r.get('sha')
    except SystemExit:
        return None


def put_file(path, content_bytes, message, token):
    sha = existing_sha(path, token)
    payload = {
        'message': message,
        'content': base64.b64encode(content_bytes).decode('ascii'),
        'branch': BRANCH,
    }
    if sha:
        payload['sha'] = sha
    return call('PUT', '/repos/%s/%s/contents/%s' % (OWNER, REPO, path), token, payload)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--version', required=True)
    ap.add_argument('--apk', required=True)
    ap.add_argument('--notes', default='')
    ap.add_argument('--notes-file', default='', help='UTF-8 文本文件，用来避开 Windows 命令行中文乱码')
    a = ap.parse_args()

    notes = a.notes
    if a.notes_file:
        with open(a.notes_file, encoding='utf-8') as f:
            notes = f.read().strip()

    token = os.environ.get('GITHUB_TOKEN', '').strip()
    if not token:
        sys.exit('没有令牌：先设置 GITHUB_TOKEN 环境变量')

    apk_path = 'apk/LiteFlix-%s.apk' % a.version
    blob = open(a.apk, 'rb').read()
    print('APK %.0f KB → %s' % (len(blob) / 1024.0, apk_path), flush=True)
    put_file(apk_path, blob, 'release %s: APK' % a.version, token)

    meta = {
        'version': a.version,
        'size': len(blob),
        'url': RAW + apk_path,
        'notes': notes or ('更新到 %s' % a.version),
        'updated': __import__('datetime').date.today().isoformat(),
    }
    body = json.dumps(meta, ensure_ascii=False, indent=2).encode('utf-8')
    put_file('latest.json', body, 'release %s: latest.json' % a.version, token)

    print('完成')
    print('  最新版: %s (%d KB)' % (a.version, len(blob) // 1024))
    print('  清单  : %slatest.json' % RAW)
    print('  安装包: %s' % meta['url'])


if __name__ == '__main__':
    main()
