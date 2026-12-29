'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8');
test('explicit startup routes to the active VOD session, not directly to video.play',()=>{
 const handler=src.split("case 'vodPlayNow':")[1].split("case 'reload':")[0];
 assert.ok(handler.includes("new Event('liteflix-vod-play-now')"));
 assert.ok(!handler.includes('v.play()'));
});
test('explicit startup waits for a decodable frame even after bypassing the buffer duration goal',()=>{
 assert.ok(src.includes('v.readyState<2||(!manualPlay&&!RECOVERY.vodBufferReady(ahead,goal,v.duration,v.currentTime))'));
 assert.ok(src.includes("v.addEventListener('liteflix-vod-play-now',requestPlayNow)"));
});
