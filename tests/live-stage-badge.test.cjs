'use strict';
const {readFileSync}=require('node:fs'),test=require('node:test'),a=require('node:assert/strict'),vm=require('node:vm');
const s=readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
function setup(){const b=s.match(/  function liveStageLabel\([\s\S]*?\n  \}/);a.ok(b);return vm.runInNewContext(b[0]+';liveStageLabel')}
test('a selected live channel is not described as playing during connection, buffering or retry',()=>{const f=setup();for(const k of ['connecting','waiting','retry','paused','ended','error',undefined])a.notEqual(f(k),'正在播');a.equal(f('playing'),'正在播');a.equal(f('paused'),'已暂停');a.equal(f('retry'),'等待重试')});
test('live confirmed badge follows observed media advancement, not a channel selection or manifest event',()=>{a.doesNotMatch(s,/on\s*\?\s*'正在播'/);a.match(s,/observePlayback\(v,current,event=>\{[\s\S]{0,100}setLiveStage\('playing'\)/);a.match(s,/state\.liveSelection = ch;\s*setLiveStage\('connecting'\)/);});

