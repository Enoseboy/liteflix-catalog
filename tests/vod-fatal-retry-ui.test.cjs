'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const js = readFileSync(new URL('../app/app.js', 'file:///'+__filename.replaceAll('\\','/')), 'utf8');
const timer = js.match(/const playTimer = setInterval\(\(\)=>\{[\s\S]*?\n    \},500\);/)[0];

test('a late buffering tick cannot replace fatal VOD retry action',()=>{
  const labels=[];
  let tick;
  let fatal=false;
  runInNewContext(timer, {
    setInterval: f=>(tick=f,1),
    current:()=>true,
    v:{dataset:{},ended:false,paused:false,seeking:false,buffered:[],currentTime:8},
    state:{get directFailed(){return fatal}},
    started:true, stallStart:5000,
    Date:{now:()=>9000},
    RECOVERY:{bufferAhead:()=>0},
    setStatus:(...args)=>labels.push(args),
  });
  tick();
  assert.equal(labels.pop()[3],'vodBufferHold');
  fatal=true;
  tick();
  assert.deepEqual(labels,[]);
});


test('a terminally failed video ignores late resume-session events',()=>{
  const m=js.match(/const session = RESUME\.bind\(v, identity, point, \{\s*(current[^\n]+)\n\s*onClear/);
  assert.ok(m);
  let terminal=false;
  const config=runInNewContext('({'+m[1]+'})', {
    current:()=>true,
    state:{get directFailed(){return terminal}},
  });
  assert.equal(config.current(),true);
  terminal=true;
  assert.equal(config.current(),false);
});
