'use strict';
// MediaSource avc1 约束位兼容：真机（小米 14 Pro / Android 17 WebView）上
// CCTV-7 直连流的 SPS 给出 avc1.640228，isTypeSupported=false / addSourceBuffer 抛 NotSupportedError；
// 把约束位归零为 avc1.640028 后可正常建 SourceBuffer 并出画（1280x720）。
const {readFileSync}=require('node:fs'),vm=require('node:vm'),test=require('node:test'),a=require('node:assert/strict');
const src=readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8');
const start=src.indexOf('  function avc1CompatMime('), end=src.indexOf('  installMediaSourceCodecCompat(global.MediaSource);');
a.ok(start>0&&end>start,'avc1 compat block present in app.js');
const block=src.slice(start,end);
const ctx={};vm.runInNewContext(block+';this.avc1CompatMime=avc1CompatMime;this.installMediaSourceCodecCompat=installMediaSourceCodecCompat;',ctx);

function fakeMS(supported){
  const calls=[];
  function MS(){}
  MS.prototype.addSourceBuffer=function(mime){calls.push(mime);if(!supported(mime)){const e=new Error('NotSupportedError');e.name='NotSupportedError';throw e;}return {mime};};
  MS.isTypeSupported=mime=>supported(mime);
  return {MS,calls};
}

test('avc1 constraint flags are zeroed while profile and level stay',()=>{
  a.equal(ctx.avc1CompatMime('video/mp4;codecs=avc1.640228'),'video/mp4;codecs=avc1.640028');
  a.equal(ctx.avc1CompatMime('video/mp4;codecs=avc1.640028'),'video/mp4;codecs=avc1.640028');
  a.equal(ctx.avc1CompatMime('audio/mp4;codecs=mp4a.40.2'),'audio/mp4;codecs=mp4a.40.2');
});

test('addSourceBuffer retries the zeroed-constraint codec only when the original is unsupported',()=>{
  const {MS,calls}=fakeMS(m=>m==='video/mp4;codecs=avc1.640028'||m==='audio/mp4;codecs=mp4a.40.2');
  ctx.installMediaSourceCodecCompat(MS);
  const ms=new MS();
  a.equal(ms.addSourceBuffer('audio/mp4;codecs=mp4a.40.2').mime,'audio/mp4;codecs=mp4a.40.2');
  a.equal(calls.length,1,'supported mime is not retried');
  a.equal(ms.addSourceBuffer('video/mp4;codecs=avc1.640228').mime,'video/mp4;codecs=avc1.640028');
  a.deepEqual(calls.slice(-2),['video/mp4;codecs=avc1.640228','video/mp4;codecs=avc1.640028']);
  a.equal(MS.isTypeSupported('video/mp4;codecs=avc1.640228'),true);
  a.equal(MS.isTypeSupported('video/mp4;codecs=avc1.640028'),true);
});

test('unrelated unsupported mime still throws and install is idempotent',()=>{
  const {MS,calls}=fakeMS(m=>m==='video/mp4;codecs=avc1.640028');
  ctx.installMediaSourceCodecCompat(MS);
  const wrapped=MS.prototype.addSourceBuffer;
  ctx.installMediaSourceCodecCompat(MS);
  a.equal(MS.prototype.addSourceBuffer,wrapped,'second install is a no-op');
  const ms=new MS();
  a.throws(()=>ms.addSourceBuffer('video/mp4;codecs=avc1.4D4028'),/NotSupportedError/);
  a.deepEqual(calls.slice(-2),['video/mp4;codecs=avc1.4D4028','video/mp4;codecs=avc1.4D0028']);
});
