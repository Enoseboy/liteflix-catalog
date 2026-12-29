'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../app/app.js'),'utf8');
const live=fs.readFileSync(path.join(__dirname,'../app/live.js'),'utf8');
const slice=app.slice(app.indexOf('  function throughProxy(url'),app.indexOf('  function playLive(url'));
const throughProxy=vm.runInNewContext(slice+';throughProxy',{});

test('http stream URLs go through the in-app proxy, https stay direct',()=>{
  assert.equal(throughProxy('https://example.test/a.m3u8'),'https://example.test/a.m3u8');
  assert.equal(throughProxy(''),'');
  const u='http://113.64.146.48:1688/hls/4/index.m3u8';
  assert.equal(throughProxy(u),'https://appassets.androidplatform.net/__proxy?u='+encodeURIComponent(u));
});

test('live catalog keeps http stream urls (proxied) while page-only still requires https',()=>{
  const saved=JSON.stringify({at:Date.now(),channels:[
    {name:'HTTP台',group:'测试',url:'http://example.test/live.m3u8'},
    {name:'网页台',group:'测试',page:'http://example.test/page'},
    {name:'HTTPS页面',group:'测试',page:'https://example.test/page'}]});
  const ctx={window:{},AbortController,setTimeout,clearTimeout,
    localStorage:{getItem:()=>saved,setItem:()=>{}},fetch:async()=>({ok:false})};
  vm.runInNewContext(live,ctx);
  const list=ctx.window.LiteFlixLive.list();
  const http=list.find(c=>c.name==='HTTP台');
  assert.equal(http&&http.url,'http://example.test/live.m3u8');
  assert.equal(http&&http.type,'hls');
  assert.equal(list.find(c=>c.name==='网页台'),undefined);
  assert.equal(list.find(c=>c.name==='HTTPS页面')?.type,'page');
});
