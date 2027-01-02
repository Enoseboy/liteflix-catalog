'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const js = readFileSync(new URL('../app/app.js', 'file:///'+__filename.replaceAll('\\','/')), 'utf8');
const timer = js.match(/let frozenAt[^;]+;\s*const playTimer = setInterval\(\(\)=>\{[\s\S]*?\n    \},500\);/)[0];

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

test('12s sustained starvation switches once, ignoring paused or advancing video',()=>{
  let now=6000,tick,failures=0;
  const v={dataset:{},paused:true,currentTime:313.2,readyState:2};
  const state={};
  runInNewContext(timer,{setInterval:f=>{tick=f},current:()=>true,v,state,document:{},navigator:{onLine:true},
    started:true,stallStart:5000,Date:{now:()=>now},RECOVERY:{bufferAhead:()=>0},setStatus:()=>{},
    recovery:{canSwitch:()=>true},token:1,failDirect:c=>{assert.equal(c,'stall');failures++;state.directFailed=true}});
  tick();now+=30000;tick();v.paused=false;v.currentTime+=1;tick();
  now+=11999;tick();assert.equal(failures,0);
  now++;tick();tick();assert.equal(failures,1);
});

test('direct policy never opens web, honors manual choice and caps switches at two',()=>{
  const {create}=require('../app/playback-recovery.js');
  const lines=['a','web','b','c','d'].map(key=>({key,kind:key==='web'?'web':'direct'}));
  for(const manual of [false,true]){
    const started=[],blocked=[];
    const c=create({mode:'vod',autoFallback:'direct',onStart:x=>started.push(x),onBlocked:x=>blocked.push(x)});
    c.choose(lines,lines[0],{manual});
    for(let i=0;i<4;i++)c.fail(started.at(-1).token,'fatal');
    assert.deepEqual(started.map(x=>x.line.key),manual?['a']:['a','b','c']);
    assert.equal(blocked.length,1);c.close();
  }
});
