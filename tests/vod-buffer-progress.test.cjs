'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const RECOVERY = require('../app/playback-recovery.js');
const path = require('node:path');
const src=readFileSync(path.join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
const paint=src.match(/    const durOf = .*?\n[\s\S]*?    const showSpin =/)[0].replace(/    const showSpin =$/,'');
function draw(time,range,duration=100){
  const buf={style:{}}, v={duration,currentTime:time,buffered:{length:range.length,start:i=>range[i][0],end:i=>range[i][1]}};
  runInNewContext(paint+'paint();',{v,RECOVERY,buf,played:{style:{}},knob:{style:{}},cur:{},dur:{},track:{setAttribute(){}},fmtT:String});
  return buf.style;
}
test('after seeking into a gap, distant decoded ranges do not show as buffered',()=>{
  const s=draw(50,[[0,12],[80,100]]);
  assert.equal(s.width,'0%');
  assert.equal(s.left,'50%');
});
test('actual contiguous ahead is drawn from playhead, clipped to the duration',()=>{
  const s=draw(20,[[0,40],[80,100]]);
  assert.equal(s.left,'20%');
  assert.equal(s.width,'20%');
  assert.equal(draw(90,[[85,150]]).width,'10%');
});
test('unknown duration stays empty',()=>{
  const s=draw(30,[[0,50]],Infinity);
  assert.equal(s.left,'0%');
  assert.equal(s.width,'0%');
});

test('seek start repaints immediately while the target has no frames',()=>{
  const m=src.match(/listen\(v,'seeking',(.*?)\);\s*\n\s*listen\(v,'seeked'/);
  assert.ok(m);
  let paints=0,spins=0;
  const cb=runInNewContext(m[1],{paint:()=>paints++,showSpin:()=>spins++});
  cb();
  assert.equal(paints,1);assert.equal(spins,1);
});