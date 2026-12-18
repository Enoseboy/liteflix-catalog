'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
test('a matched URL is not proof of video; interrupted and failed playback lose the confirmed label',()=>{
 const block=src.match(/  function vodChipLabel\([\s\S]*?\n  \}/);
 assert.ok(block);
 const state={failedSites:new Set(),verifiedSite:null,directTried:{}};
 const label=vm.runInNewContext(block[0]+';vodChipLabel',{state});
 assert.equal(label('a',{},'a'),'待确认播放');
 assert.equal(label('b',{},'a'),'匹配待播');
 state.verifiedSite='a';assert.equal(label('a',{},'a'),'已确认播放');
 assert.equal(label('a',{},'b'),'匹配待播');
 state.failedSites.add('a');assert.equal(label('a',{},'a'),'播放失败');
 assert.equal(label('c',null,'a'),'待解析');
 state.directTried.c=true;assert.equal(label('c',null,'a'),'无匹配');
});

