'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {create,bufferAhead,vodBufferGoal}=require('../app/playback-recovery.js');
const A={key:'A',kind:'direct'},B={key:'B',kind:'direct'},W={key:'W',kind:'web'};
test('manual VOD never falls back; reconnect retries only the selected line with its checkpoint',()=>{
 const started=[], blocked=[]; let online,timeout;
 const c=create({mode:'vod',autoFallback:false,onBlocked:x=>blocked.push(x),onStart:x=>started.push(x),events:{addEventListener:(k,f)=>online=f,removeEventListener(){}},clock:{now:()=>0,set:f=>(timeout=f,1),clear:()=>{timeout=null}}});
 const a=c.choose([A,B,W],A);
 c.arm(a);timeout();assert.equal(blocked.at(-1).reason,'startup-timeout');
 assert.equal(c.current(a),true);
 online();assert.deepEqual(started.map(x=>x.line.key),['A','A']);
 assert.equal(c.current(a),false);
 const r=started.at(-1).token;c.progressed(r,{at:31});
 c.fail(r,'stall');assert.equal(blocked.at(-1).reason,'stall');
 online();assert.deepEqual(started.map(x=>x.line.key),['A','A','A']);assert.equal(started.at(-1).checkpoint.at,31);
 assert.equal(c.retry(),undefined);
 c.fail(started.at(-1).token,'fatal');assert.equal(blocked.at(-1).reason,'fatal');
 c.retry();assert.deepEqual(started.map(x=>x.line.key),['A','A','A','A']);
 c.choose([A,B,W],B,{manual:true,keepCheckpoint:true});assert.equal(started.at(-1).checkpoint.at,31);
 const w=c.choose([A,B,W],W,{manual:true});c.fail(w,'fatal');online();assert.equal(started.at(-1).line,W);
});
test('read only contiguous bytes near the playhead, not distant ranges',()=>{
 const b={length:2,start:i=>[0,22][i],end:i=>[5,31][i]};
 assert.equal(bufferAhead(b,3),2);assert.equal(bufferAhead(b,11),0);assert.equal(bufferAhead(b,25),6);
 assert.equal(bufferAhead(b,21.7),0);assert.equal(bufferAhead(b,NaN),0);
});
test('quick start, slow start and end-of-file use bounded thresholds',()=>{
 assert.equal(vodBufferGoal(100,40,2),1.5);
 assert.equal(vodBufferGoal(5000,40,2),6);
 assert.equal(vodBufferGoal(5000,40,39.8),0.2);
 assert.equal(vodBufferGoal(5000,Infinity,3),6);
});

