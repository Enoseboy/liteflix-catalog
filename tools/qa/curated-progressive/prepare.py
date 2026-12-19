"""Stage a fresh copy of an A27 ordinary *QA* app for a curated progressive test.

Build unsigned from the staged copy. Do not supply any key or modify original checkout,
production assets, installed app data or catalogue. This overlay does not ship.
"""
from pathlib import Path
import argparse
import re
import shutil

PACKAGE = 'app.liteflix.mobile.a3pauseqa'

def once(s, old, new):
    if s.count(old) != 1:
        raise ValueError(f'A27 insertion point not unique: {old}')
    return s.replace(old, new, 1)

def stage(source, staging):
    source, staging = source.resolve(), staging.resolve()
    if staging.exists() or staging.is_relative_to(source) or source == staging:
        raise ValueError('choose a new staging directory outside the source')
    android = source / 'android'
    impl, = list((android / 'src').rglob('MainActivity.java'))
    manifest = (android / 'AndroidManifest.xml').read_text(encoding='utf-8-sig')
    java = impl.read_text(encoding='utf-8-sig')
    if f'package="{PACKAGE}"' not in manifest or f'package {PACKAGE};' not in java:
        raise ValueError('refusing: input is not the established same-package QA build')
    assets = android / 'assets'
    if not (assets / 'app.js').is_file() or not (assets / 'index.html').is_file():
        raise ValueError('use ordinary QA staging with compiled input assets')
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
    shutil.copytree(android / 'src', staging / 'src')
    shutil.copytree(android / 'res', staging / 'res')
    shutil.copytree(assets, staging / 'assets')
    manifest = re.sub(r'android:versionCode="[^"]*"', 'android:versionCode="20774"', manifest, count=1)
    manifest = re.sub(r'android:versionName="[^"]*"', 'android:versionName="2.7.2-a27-curated-qa"', manifest, count=1)
    (staging / 'AndroidManifest.xml').write_text(manifest, encoding='utf-8')
    copied = staging / impl.relative_to(android)
    copied.write_text(java, encoding='utf-8', newline='\n')
    shutil.copyfile(fixture / 'CuratedProgressiveMedia.java', copied.with_name('CuratedProgressiveMedia.java'))
    for file in ['qa-curated-progressive.html', 'qa-curated-progressive.js']:
        shutil.copyfile(fixture / file, staging / 'assets' / file)

if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('ordinary_qa_stage', type=Path)
    p.add_argument('new_stage', type=Path)
    opts = p.parse_args()
    stage(opts.ordinary_qa_stage, opts.new_stage)
