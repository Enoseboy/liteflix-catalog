'use strict';
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const source=readFileSync(require('node:path').join(__dirname,'qa-curated-progressive.js'),'utf8');

function mock({brokenSeek=false, noFrameCallback=false}={}){
  let now=0, ct=0, seek=false, afterSeek=false, pending=null, click, requests=[];
  const out={textContent:'not started'};
  const run={addEventListener(n,h){assert.equal(n,'click');click=h;},disabled:false};
  const v={
    pause(){this.paused=true;},
    play(){this.paused=false;return Promise.resolve();},
    get currentTime(){return ct;},
    set currentTime(val){ct=val;afterSeek=seek=true;},
    set src(val){requests.push(val);},
    load(){},
    removeAttribute(n){assert.equal(n,'src');requests.push('removed');},
    cancelVideoFrameCallback(){pending=null;},
    requestVideoFrameCallback(fn){pending=fn;return 1;},
    get seeking(){return seek;},
    error:null,paused:true,duration:454.928,videoWidth:1920,videoHeight:1080,
  };
  if(noFrameCallback) v.requestVideoFrameCallback=undefined;
  const elements={video:v,out,run};
  vm.runInNewContext(source,{
    document:{getElementById:k=>elements[k]},
    performance:{now:()=>now},
    setTimeout(cb,ms){queueMicrotask(()=>{
      now+=ms;
      if(!v.paused && !(afterSeek&&brokenSeek)){
        seek=false;
        ct+=ms/1000;
        if(pending){const frame=pending;pending=null;frame(now,{mediaTime:ct});}
      }
      cb();
    });}
  });
  return {run,v,click,out,requests};
}

test('waits for present frames, seeks, holds position while paused, resumes and removes source',async()=>{
  const s=mock();
  await s.click();
  assert.match(s.out.textContent,/START 1920x1080/);
  assert.match(s.out.textContent,/SEEK 60\./);
  assert.match(s.out.textContent,/PAUSE 60\./);
  assert.match(s.out.textContent,/RESUME 60\./);
  assert.match(s.out.textContent,/PASS:/);
  assert.ok(s.v.paused&&!s.run.disabled);
  assert.deepEqual(s.requests,['/qa-curated-file.webm','removed']);
});

test('cannot pass seek without a decoded frame at target; cleans up',async()=>{
  const s=mock({brokenSeek:true});
  await s.click();
  assert.match(s.out.textContent,/FAIL: post-seek decoded frame timed out/);
  assert.doesNotMatch(s.out.textContent,/PASS:|RESUME/);
  assert.deepEqual(s.requests,['/qa-curated-file.webm','removed']);
});

test('unsupported frame callback does not even request media',async()=>{
  const s=mock({noFrameCallback:true});
  await s.click();
  assert.match(s.out.textContent,/INCOMPLETE/);
  assert.deepEqual(s.requests,[]);
  assert.equal(s.run.disabled,false);
});
