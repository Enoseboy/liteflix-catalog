'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8');
const fn=src.match(/    function togglePlayback\(\)\{[\s\S]*?\n    \}/)[0];
function gesture({paused=true,permit=true,disposed=false,error=null}={}){
  let played=0,stopped=0,guarded=0;
  const v={paused,error,pause(){stopped++;},play(){played++;return Promise.resolve();}};
  vm.runInNewContext(fn+'togglePlayback()', {v,disposed,allowToggle(){guarded++;return permit;},cancelTap(){},reveal(){},hint(){}});
  return [played,stopped,guarded];
}
test('VOD playback gesture cannot bypass startup or a pending resume',()=>assert.deepEqual(gesture({permit:false}),[0,0,1]));
test('a terminal or removed video cannot be revived by its old controls',()=>{
  for(const config of [{error:{}},{disposed:true}]) assert.deepEqual(gesture(config),[0,0,0]);
});
test('healthy playback gestures still pause and continue',()=>{
  assert.deepEqual(gesture({paused:false}),[0,1,1]);
  assert.deepEqual(gesture(),[1,0,1]);
});
test('online VOD binds its control guard to the mounted session and prebuffer state',()=>{
  assert.match(src,/mountControls\(wrap,v,\(\)=>current\(\)&&!state\.directFailed&&session\.allowsPlay\(\)&&started\)/);
});

