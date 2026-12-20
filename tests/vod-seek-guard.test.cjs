'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
test('seek bar cannot move the playhead after failure or before the session is ready',()=>{
 const seek=src.match(/    const seekAt = .*?\n[\s\S]*?\n    \};/)[0];
 for(const allowed of [false,true]){
  const v={currentTime:6};
  vm.runInNewContext(seek+'seekAt(70)',{v,clampSeek:(d,n)=>n,canSeek:()=>allowed,durOf:()=>100,track:{getBoundingClientRect:()=>({left:0,width:100})}});
  assert.equal(v.currentTime,allowed?70:6);
 }
});

test('exact-end seeks park just before the last frame instead of ending playback',()=>{
 const fn=src.match(/    const clampSeek = .*?;/)?.[0];
 assert.ok(fn);
 const clamp=vm.runInNewContext(fn+'clampSeek',{Math});
 assert.equal(clamp(48,48),47.5);assert.equal(clamp(48,70),47.5);
 assert.equal(clamp(48,12),12);assert.equal(clamp(48,-1),0);
 assert.equal(clamp(.1,1),.099);
});