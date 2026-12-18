'use strict';
const {readFileSync}=require('node:fs'),test=require('node:test'),a=require('node:assert/strict'),vm=require('node:vm');
const s=readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
function impl(){const block=s.match(/  function liveCanPause\([\s\S]*?\n  \}/);a.ok(block);return vm.runInNewContext(block[0]+';liveCanPause')}
test('an in-flight live start or delayed retry can be paused before a frame exists',()=>{const can=impl();for(const stage of ['connecting','waiting','retry'])a.equal(can({paused:true},{liveStage:stage}),true);a.equal(can({paused:false},{liveStage:'playing'}),true);});
test('manual holds and autoplay gesture gates remain resumable instead of entering a new hold',()=>{const can=impl();a.equal(can({paused:true},{liveUserPaused:true,liveStage:'waiting'}),false);a.equal(can({paused:true},{liveGesture:()=>{},liveStage:'connecting'}),false);a.equal(can({paused:true},{liveStage:'ended'}),false);a.equal(can(null,{}),false)});
test('a late manifest cannot start playback under a manual hold',()=>{const play=s.slice(s.indexOf('  function playLive('),s.indexOf('  function destroyLive('));a.match(play,/if\(!current\(\)\|\|state\.liveUserPaused\)return;/)});

