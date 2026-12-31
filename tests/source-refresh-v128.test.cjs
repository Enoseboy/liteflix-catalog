const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const src=require('node:fs').readFileSync(require.resolve('../app/mac-source.js'),'utf8');
for(const late of [false,true]) test('same ID refresh rejects stale search cache, late='+late,async()=>{
  let release, host='old.invalid';
  const window={};
  const fetch=async url=>{
    const h=new URL(url).hostname;
    if(!url.includes('ac=detail')) return {ok:true,json:async()=>({sites:[{id:'one',api:'https://'+host}]})};
    if(late && h==='old.invalid') await new Promise(r=>release=r);
    return {ok:true,text:async()=>JSON.stringify({list:[{vod_id:1,vod_name:'样片',vod_play_url:'正片$https://'+h+'/v.m3u8'}]})};
  };
  vm.runInNewContext(src,{window,fetch,AbortController,setTimeout,clearTimeout,URL});
  const m=window.LiteFlixMac;
  await m.bootSources();
  const old=m.searchSites('样片');
  if(!late) await old;
  host='new.invalid';
  await m.bootSources();
  if(late){await m.searchSites('样片'); release();await old;}
  assert.equal((await m.searchSites('样片'))[0].site.api,'https://new.invalid');
});
