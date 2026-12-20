"""Stage a fresh copy of an A27 ordinary *QA* app for a curated progressive test.

Build unsigned from the staged copy. Do not supply any key or modify original checkout,
production assets, installed app data or catalogue. This overlay does not ship.
"""
from pathlib import Path
import argparse
import hashlib
import re
import shutil
from xml.etree import ElementTree as ET
from zipfile import ZipFile

PACKAGE = 'app.liteflix.mobile.a3pauseqa'
ANDROID = '{http://schemas.android.com/apk/res/android}'
BASELINE_VERSION_CODE = '20772'
BASELINE_ASSET_COUNT = 17
# docs/debug/2026-12-19-phone-a27-live-start.md: SHA-256 of the APK read back on Xiaomi.
BASELINE_APK_SHA256 = 'ea3a2df4f88d60c77200f6b51fa549401f284e72eef3e7515cb8b027b22ab233'
QA_ASSETS = ('qa-curated-progressive.html', 'qa-curated-progressive.js')

def once(s, old, new):
    if s.count(old) != 1:
        raise ValueError(f'A27 insertion point not unique: {old}')
    return s.replace(old, new, 1)


def manifest_root(text):
    try:
        root = ET.fromstring(text)
    except ET.ParseError as exc:
        raise ValueError('invalid Android manifest') from exc
    if root.tag != 'manifest' or root.get('package') != PACKAGE:
        raise ValueError('refusing: input is not the established same-package QA build')
    return root


def staged_manifest(manifest):
    root = manifest_root(manifest)
    if root.get(ANDROID + 'versionCode') != BASELINE_VERSION_CODE:
        raise ValueError(f'ordinary QA manifest must have versionCode {BASELINE_VERSION_CODE}')
    if not (root.get(ANDROID + 'versionName') or '').strip():
        raise ValueError('ordinary QA manifest must have a versionName')
    for attribute, value in (('versionCode', '20774'), ('versionName', '2.7.2-a27-curated-qa')):
        pattern = r'''(?<![\w:-])android:''' + attribute + r'''\s*=\s*(?:"[^"]*"|'[^']*')'''
        manifest, count = re.subn(pattern, f'android:{attribute}="{value}"', manifest)
        if count != 1 or manifest_root(manifest).get(ANDROID + attribute) != value:
            raise ValueError(f'cannot update exactly one Android {attribute} attribute')
    return manifest


def digest(stream):
    sha = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b''):
        sha.update(block)
    return sha.hexdigest()


def ordinary_assets(known_apk):
    # The APK digest, not the source directory or an editable list, anchors these
    # assets to the A27 R2 package actually read back during handset QA.
    with known_apk.open('rb') as artifact:
        if digest(artifact) != BASELINE_APK_SHA256:
            raise ValueError('baseline APK SHA-256 does not match the verified A27 R2 receipt')
        artifact.seek(0)
        with ZipFile(artifact) as apk:
            expected = {}
            folded = set()
            for member in apk.infolist():
                if member.is_dir() or not member.filename.startswith('assets/'):
                    continue
                name = member.filename[len('assets/'):]
                if '\\' in name or any(part in ('', '.', '..') for part in name.split('/')):
                    raise ValueError('invalid path in baseline APK asset list')
                if name.casefold() in folded:
                    raise ValueError('duplicate asset path in baseline APK')
                folded.add(name.casefold())
                with apk.open(member) as stream:
                    expected[name] = digest(stream)
    if len(expected) != BASELINE_ASSET_COUNT or not {'app.js', 'index.html'} <= expected.keys():
        raise ValueError(f'baseline APK must contain the expected {BASELINE_ASSET_COUNT} ordinary assets')
    if expected.keys() & set(QA_ASSETS):
        raise ValueError('baseline APK must not contain curated QA assets')
    return expected


def check_assets(directory, expected):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError('ordinary QA assets must be a real directory')
    actual = {}
    for path in directory.rglob('*'):
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise ValueError('ordinary QA assets cannot include links or special files')
        if path.is_file():
            actual[path.relative_to(directory).as_posix()] = path
    missing, extra = sorted(expected.keys() - actual.keys()), sorted(actual.keys() - expected.keys())
    if missing or extra:
        raise ValueError(f'ordinary QA asset paths differ: missing={missing}; extra={extra}')
    mismatched = []
    for name in sorted(expected):
        with actual[name].open('rb') as stream:
            if digest(stream) != expected[name]:
                mismatched.append(name)
    if mismatched:
        raise ValueError(f'ordinary QA asset bytes differ: {mismatched}')


def stage(source, staging, *, baseline_apk):
    source, staging = source.resolve(), staging.resolve()
    if staging.exists() or staging.is_relative_to(source) or source == staging:
        raise ValueError('choose a new staging directory outside the source')
    android = source / 'android'
    impl, = list((android / 'src').rglob('MainActivity.java'))
    manifest = staged_manifest((android / 'AndroidManifest.xml').read_text(encoding='utf-8-sig'))
    java = impl.read_text(encoding='utf-8-sig')
    if re.findall(r'(?m)^\s*package\s+([\w.]+)\s*;\s*$', java) != [PACKAGE]:
        raise ValueError('refusing: input is not the established same-package QA build')
    assets = android / 'assets'
    expected = ordinary_assets(baseline_apk)
    check_assets(assets, expected)
    java = once(java, 'private boolean qa;', 'private boolean qa;\n    private boolean curatedProgressiveQa;')
    java = once(java, '        qa = getIntent().getBooleanExtra("liteflix_qa", false);',
        '        curatedProgressiveQa = "'+PACKAGE+'".equals(getPackageName()) && getIntent().getBooleanExtra("liteflix_curated_progressive_qa", false);\n'
        '        qa = !curatedProgressiveQa && getIntent().getBooleanExtra("liteflix_qa", false);')
    java = once(java, '                if (OFFLINE_HOST.equals(uri.getHost())) return serveOffline(uri);',
        '                final String curatedPath = uri.getPath();\n'
        '                if (HOST.equals(uri.getHost()) && CuratedProgressiveMedia.PATH.equals(curatedPath))\n'
        '                    return CuratedProgressiveMedia.serve(request, HOST, curatedProgressiveQa);\n'
        '                if (HOST.equals(uri.getHost()) && ("/qa-curated-progressive.html".equals(curatedPath) || "/qa-curated-progressive.js".equals(curatedPath))) {\n'
        '                    if (!curatedProgressiveQa || !("https://" + HOST + curatedPath).equals(uri.toString()))\n'
        '                        return localError(404, "Not Found");\n'
        '                } else if (curatedProgressiveQa) return localError(404, "Not Found");\n'
        '                if (OFFLINE_HOST.equals(uri.getHost())) return serveOffline(uri);')
    java = once(java, '                if (HOST.equals(uri.getHost())) return false;',
        '                if (curatedProgressiveQa)\n'
        '                    return !("https://" + HOST + "/qa-curated-progressive.html").equals(uri.toString());\n'
        '                if (HOST.equals(uri.getHost())) return false;')
    java = once(java, '        web.addJavascriptInterface(new Bridge(), "LiteFlixNative");',
        '        if (!curatedProgressiveQa) web.addJavascriptInterface(new Bridge(), "LiteFlixNative");')
    java = once(java, '        web.loadUrl("https://" + HOST + (qa ? "/qa.html" : "/index.html"));',
        '        web.loadUrl("https://" + HOST + (curatedProgressiveQa ? "/qa-curated-progressive.html" : qa ? "/qa.html" : "/index.html"));')
    fixture = Path(__file__).parent
    staging.mkdir()
    try:
        shutil.copytree(android / 'src', staging / 'src')
        shutil.copytree(android / 'res', staging / 'res')
        shutil.copytree(assets, staging / 'assets', symlinks=True)
        check_assets(staging / 'assets', expected)
        (staging / 'AndroidManifest.xml').write_text(manifest, encoding='utf-8')
        copied = staging / impl.relative_to(android)
        copied.write_text(java, encoding='utf-8', newline='\n')
        shutil.copyfile(fixture / 'CuratedProgressiveMedia.java', copied.with_name('CuratedProgressiveMedia.java'))
        for file in QA_ASSETS:
            shutil.copyfile(fixture / file, staging / 'assets' / file)
    except Exception:
        # Only remove the incomplete output owned by this process; mkdir above
        # refuses pre-existing directories before entering this cleanup.
        shutil.rmtree(staging)
        raise


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('ordinary_qa_stage', type=Path)
    p.add_argument('new_stage', type=Path)
    p.add_argument('--baseline-apk', required=True, type=Path,
                   help='existing ordinary A27 R2 APK matching the documented installed-package digest')
    opts = p.parse_args()
    stage(opts.ordinary_qa_stage, opts.new_stage, baseline_apk=opts.baseline_apk)
