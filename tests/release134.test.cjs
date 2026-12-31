const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const java=read('app/android/src/app/liteflix/mobile/MainActivity.java');
const build=read('app/android/build.ps1');
test('production webview and QA require debug build',()=>{
 assert.match(java,/boolean debugBuild = .*FLAG_DEBUGGABLE/);
 assert.match(java,/qa = debugBuild &&/);
 assert.match(java,/setWebContentsDebuggingEnabled\(debugBuild\)/);
 assert.doesNotMatch(java,/setWebContentsDebuggingEnabled\(true/);
 assert.doesNotMatch(read('app/android/AndroidManifest.xml'),/android:debuggable="true"/);
});
test('all bundled scripts exist and QA media is excluded',()=>{
 const list=build.match(/\$webFiles = @\(([^)]+)\)/)[1];
 const files=Array.from(list.matchAll(/'([^']+)'/g),m=>m[1]);
 for(const f of files)assert.ok(read('app/'+f).length);
 for(const m of read('app/index.html').matchAll(/<script[^>]+src="([^"?]+)[^"]*"/g))assert.ok(files.includes(m[1].replace(/^\.\//,'')),m[1]);
 assert.doesNotMatch(list,/qa\.(mp4|html)/);
 assert.match(build,/throw "Missing release asset/);
});
test('release checks signing identity before reporting success',()=>{
 assert.match(build,/verify --print-certs/);
 assert.match(build,/1ca02f6a155fcfc4a07c6b980ad928edf8bd44cdb4dc39d67d46297610906a73/);
 assert.ok(build.indexOf('Unexpected release signing certificate')<build.indexOf('BUILD_OK'));
});

test('local production signing also checks the original identity',()=>{
 assert.ok(build.includes("([xml]$man).manifest.package -eq 'app.liteflix.mobile'"));
});
