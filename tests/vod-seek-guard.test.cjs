'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
test('seek bar cannot move the playhead after failure or before the session is ready',()=>{
 const seek=src.match(/    const seekAt = .*?\n[\s\S]*?\n    \};/)[0];
 for(const allowed of [false,true]){
  const v={currentTime:6};
  vm.runInNewContext(seek+'seekAt(70)',{v,canSeek:()=>allowed,durOf:()=>100,track:{getBoundingClientRect:()=>({left:0,width:100})}});
  assert.equal(v.currentTime,allowed?70:6);
 }
});
