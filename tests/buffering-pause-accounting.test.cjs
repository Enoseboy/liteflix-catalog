'use strict';
const {readFileSync}=require('node:fs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {runInNewContext}=require('node:vm');

const code=readFileSync(process.env.A3_JS || require('node:path').join(__dirname,'../app/app.js'),'utf8').replaceAll('\r\n','\n');
const start=code.indexOf('    const bornAt = Date.now();\n    const frameRequest=v.requestVideoFrameCallback');
const end=code.indexOf("\n    if (window.Hls && window.Hls.isSupported())",start);
assert(start>=0&&end>start,'expected A3 VOD stall lifecycle');
function driver(){
    let now=1000,serial=0;
    const timers=new Map(), events=new Map(), metrics=[],fails=[];
    const v={paused:false,seeking:false,readyState:2,currentTime:12,
        addEventListener(k,f){if(!events.has(k)) events.set(k,[]);events.get(k).push(f)}};
    const state={};
    runInNewContext(code.slice(start,end),{
        Date:{now:()=>now}, v, state,
        Math, Number, active:true, disposeControls:null, playTimer:null, current:()=>true, token:1,
        recovery:{progressed:()=>{},fail:(_,why)=>fails.push({why,at:now})},
        session:{checkpoint:()=>({at:12}),allowsPlay:()=>!v.paused,dispose:()=>{}},
        playbackMetric:(key,x)=>metrics.push({key,count:x.count,totalMs:x.totalMs}),
        setTimeout:(f,delay)=>{const id=++serial;timers.set(id,{f,due:now+delay});return id},
        clearTimeout:id=>timers.delete(id)
    });
    const emit=k=>{ if(k==='pause')v.paused=true; if(k==='play'||k==='playing')v.paused=false;
        (events.get(k)||[]).forEach(f=>f()) };
    const step=dt=>{const end=now+dt; while(true){
        const next=[...timers].filter(([,t])=>t.due<=end).sort((a,b)=>a[1].due-b[1].due)[0];
        if(!next)break;const [id,t]=next;timers.delete(id);now=t.due;t.f();
    }now=end};
    return {emit,step,fails,v,finish:()=>{state.mountCleanup();return metrics[0]}};
}
test('repeated paused spans are excluded once, recovery still arms on its original clock',()=>{
    const d=driver();
    d.emit('waiting'); d.step(350);
    d.emit('pause');d.step(1000);d.emit('pause');d.step(3000);
    d.emit('play');d.emit('play');d.emit('waiting');d.step(525);
    d.emit('pause');d.step(2200);d.emit('play');
    d.emit('waiting');d.step(1200);d.emit('playing');
    assert.deepEqual(d.fails,[{why:'stall',at:9000}]);
    assert.deepEqual(d.finish(),{key:'vod-buffering',count:3,totalMs:2075});
});
test('paused teardown subtracts only overlap with the active waiting interval',()=>{
    const d=driver();
    d.emit('pause');d.step(2000);d.emit('play');
    d.emit('waiting');d.step(400);d.emit('pause');d.step(9000);
    assert.deepEqual(d.fails,[]);
    assert.deepEqual(d.finish(),{key:'vod-buffering',count:1,totalMs:400});
});
test('scrub does not start a new stall interval and normal playback keeps its total',()=>{
    const d=driver();
    d.v.seeking=true;d.emit('waiting');d.step(20000);
    d.v.seeking=false;d.emit('playing');d.emit('waiting');d.step(500);d.emit('playing');
    assert.deepEqual(d.fails,[]);
    assert.deepEqual(d.finish(),{key:'vod-buffering',count:2,totalMs:500});
});
test('real stall without pause keeps 8 second recovery threshold',()=>{
    const d=driver();d.emit('waiting');d.step(8000);
    assert.deepEqual(d.fails,[{why:'stall',at:9000}]);
    assert.deepEqual(d.finish(),{key:'vod-buffering',count:1,totalMs:8000});
});

