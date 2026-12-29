'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs');
const src=fs.readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8');
test('terminal VOD failure stops the spinner and rejects late buffering events',()=>{
 const mount=src.split('function mountControls')[1].split('function playbackMetric')[0];
 assert.ok(mount.includes('if (spinTimer || terminal) return'));
 assert.ok(mount.includes('stop.terminal=()=>{terminal=true;hideSpin();}'));
 const failure=src.split('const failed = () => {')[1].split('let stalls')[0];
 assert.ok(failure.includes('disposeControls?.terminal?.()'));
});
