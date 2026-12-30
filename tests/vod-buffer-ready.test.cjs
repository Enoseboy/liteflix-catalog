'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../app/playback-recovery.js');
const range=(start,end)=>({length:1,start:()=>start,end:()=>end});
test('held buffer only marks ready for contiguous playback and caps the goal near the end',()=>{
 assert.deepEqual(R.vodHeldBuffer(range(3,7.21),60,4,4),{seconds:'3.2',ready:false});
 assert.deepEqual(R.vodHeldBuffer(range(3,14.07),60,4,4),{seconds:'10.1',ready:true});
 assert.deepEqual(R.vodHeldBuffer(range(40,41),41,40.5,4),{seconds:'0.5',ready:true});
 assert.deepEqual(R.vodHeldBuffer(range(7,18),41,4,4),{seconds:'0.0',ready:false});
 assert.equal(R.vodHeldBuffer(range(3,40),60,4,1).ready,false);
});
test('a fully buffered short VOD starts despite sub-millisecond end rounding',()=>{
 assert.equal(R.vodBufferReady(5.999999,6,5.999999,0),true);
 assert.equal(R.vodHeldBuffer(range(0,5.999999),5.999999,0,4).ready,true);
 assert.equal(R.vodBufferReady(2,6,5.999999,0),false);
 assert.equal(R.vodBufferReady(5.94,6,5.999999,0),false);
 assert.equal(R.vodBufferReady(5.999999,6,3600,0),false);
});
