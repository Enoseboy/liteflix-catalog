const path=require('node:path'),APP=path.join(__dirname,'..','app');
const fs=require('node:fs'),assert=require('node:assert/strict'),test=require('node:test');
test('local scripts referenced by offline shell are cached exactly',()=>{
 const html=fs.readFileSync(path.join(APP,'index.html'),'utf8'),sw=fs.readFileSync(path.join(APP,'sw.js'),'utf8');
 const assets=sw.match(/const FILES=\[(.*?)\]/)[1];
 for(const [,script] of html.matchAll(/<script src="([^"]+)"/g))assert.ok(assets.includes("'./"+script+"'"),script);
});
