#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""读写 liteflix-catalog 仓库里的配置文件。

用法：
  GITHUB_TOKEN="$(cat '<密钥路径>')" python tools/gh_config.py show sources.json
  GITHUB_TOKEN="$(cat '<密钥路径>')" python tools/gh_config.py show latest.json
  GITHUB_TOKEN="$(cat '<密钥路径>')" python tools/gh_config.py put sources.json publish/sources.json
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request

OWNER = 'Enoseboy'
REPO = 'liteflix-catalog'
BRANCH = 'main'
API = 'https://api.github.com'


def call(method, path, token, payload=None):
    req = urllib.request.Request(
        API + path,
        data=None if payload is None else json.dumps(payload).encode('utf-8'),
        method=method,
        headers={
            'Authorization': 'Bearer ' + token,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'LiteFlix-config-bot',
            'Content-Type': 'application/json',
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8', 'ignore')[:300]
        raise SystemExit('GitHub %s %s 失败: %s %s' % (method, path, e.code, body))


def get_file(token, name):
    path = '/repos/%s/%s/contents/%s?ref=%s' % (OWNER, REPO, name, BRANCH)
    meta = call('GET', path, token)
    raw = base64.b64decode(meta['content'])
    return meta['sha'], raw.decode('utf-8')


def put_file(token, name, text, message):
    path = '/repos/%s/%s/contents/%s' % (OWNER, REPO, name)
    try:
        sha = call('GET', path + '?ref=' + BRANCH, token)['sha']
    except SystemExit:
        sha = None
    payload = {
        'message': message,
        'content': base64.b64encode(text.encode('utf-8')).decode('ascii'),
        'branch': BRANCH,
    }
    if sha:
        payload['sha'] = sha
    r = call('PUT', path, token, payload)
    return r.get('commit', {}).get('sha', '')[:10]


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    token = os.environ.get('GITHUB_TOKEN')
    if not token:
        raise SystemExit('缺少 GITHUB_TOKEN')
    cmd = sys.argv[1]
    if cmd == 'show':
        sha, text = get_file(token, sys.argv[2])
        sys.stdout.write(text)
        sys.stderr.write('\n[sha %s]\n' % sha[:10])
    elif cmd == 'put':
        name, src = sys.argv[2], sys.argv[3]
        text = open(src, encoding='utf-8').read()
        sha = put_file(token, name, text, 'chore(%s): 更新配置' % name)
        print('ok %s commit=%s' % (name, sha))
    elif cmd == 'set-notes':
        text = open(sys.argv[2], encoding='utf-8').read().strip()
        sha, raw = get_file(token, 'latest.json')
        meta = json.loads(raw)
        meta['notes'] = text
        body = json.dumps(meta, ensure_ascii=False, indent=2)
        new = put_file(token, 'latest.json', body, 'chore(latest.json): fix notes encoding')
        safe = text[:12].encode('ascii', 'replace').decode('ascii')
        print('ok latest.json commit=%s notes_prefix=%s len=%d' % (new, safe, len(text)))
    else:
        raise SystemExit(__doc__)


if __name__ == '__main__':
    main()
