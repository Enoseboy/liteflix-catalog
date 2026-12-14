#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""算发布版本号与更新说明，写进 GITHUB_OUTPUT。

规则：
  workflow_dispatch -> 用输入的 version（升 minor/major 时手动）
  tag 推送          -> 去掉 v 前缀
  main 分支推送     -> 远端 latest.json 的补丁位 +1（先 fetch origin main，
                       避免两个排队的运行算出同一个号）

更新说明：
  手动且填了 notes -> 用填的
  否则取上次 `release ...` 提交之后、app/ 下的提交标题，最多 8 条，用 | 分隔

注意：Windows 上 open() 默认按 cp1252 解码，latest.json 含中文会直接崩，
所以这里所有文件读写都显式写 encoding='utf-8'。
"""
import json
import os
import subprocess
import sys

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

MAX_NOTES = 8


def run(*args):
    return subprocess.run(args, capture_output=True, text=True,
                          encoding='utf-8', errors='replace')


def read_version(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)['version']


def parts(version):
    p = [int(x) for x in version.strip().lstrip('v').split('.')]
    while len(p) < 3:
        p.append(0)
    return p[:3]


def bump(version):
    a, b, c = parts(version)
    return '%d.%d.%d' % (a, b, c + 1)


def to_code(version):
    a, b, c = parts(version)
    return a * 10000 + b * 100 + c


def notes():
    prev = run('git', 'log', '--grep=^release ', '-n1', '--format=%H').stdout.strip()
    rng = prev + '..HEAD' if prev else 'HEAD'
    out = run('git', 'log', rng, '--pretty=format:%s', '--', 'app').stdout
    lines = [l.strip() for l in out.splitlines()
             if l.strip() and not l.strip().startswith('release ')]
    return '|'.join(lines[:MAX_NOTES]) if lines else '自动发版'


def remote_version():
    """远端 main 的 latest.json 版本；取不到就返回 None。"""
    # 不要用 --depth=1：它会把本地仓库变成浅克隆，之后 git log 只剩一个提交，
    # 更新说明就退化成一条。仓库很小，直接增量 fetch。
    run('git', 'fetch', '--no-tags', 'origin', 'main')
    r = run('git', 'show', 'origin/main:latest.json')
    if r.returncode == 0 and r.stdout.strip():
        try:
            return json.loads(r.stdout)['version']
        except Exception:
            return None
    return None


def main():
    event = os.environ.get('EVENT', '')
    ref_type = os.environ.get('REF_TYPE', '')
    notes_override = os.environ.get('INPUT_NOTES', '').strip()

    if event == 'workflow_dispatch':
        version = os.environ.get('INPUT_VERSION', '').strip()
        text = notes_override
    elif ref_type == 'tag':
        version = os.environ.get('REF_NAME', '').strip().lstrip('v')
        text = notes_override
    else:
        # 先算说明（依赖本地完整历史），再去 fetch 远端版本
        text = notes_override or notes()
        base = remote_version()
        if not base:
            base = read_version('latest.json')
        version = bump(base)
        print('基准版本 %s -> %s' % (base, version))

    if not version:
        raise SystemExit('版本号为空')

    text = text or notes()
    code = to_code(version)

    lines = ['version=' + version,
             'code=' + str(code),
             'notes<<__END__',
             text,
             '__END__']
    body = '\n'.join(lines) + '\n'
    print('version=%s code=%s' % (version, code))
    print('notes=%r' % text)

    out = os.environ.get('GITHUB_OUTPUT')
    if out:
        with open(out, 'a', encoding='utf-8', newline='\n') as f:
            f.write(body)


if __name__ == '__main__':
    main()
