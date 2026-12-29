const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../app/mac-source.js'),'utf8');
function resolver(groups) {
  const window = {};
  const media = {key:'fixture', name:'回归样片',type:'tv',year:2026};
  const urls = groups.map((labels,i)=>labels.map((label,j)=>label+'$https://test.invalid/'+i+'/'+j+'.m3u8').join('#')).join('$$$');
  const list = [{vod_id:1,vod_name:media.name,vod_year:2026,vod_play_url:urls}];
  const fetch = async()=>({ok:true,text:async()=>JSON.stringify({list})});
  vm.runInNewContext(source,{window,fetch,setTimeout,clearTimeout,AbortController,URL});
  const mac = window.LiteFlixMac;
  mac.SITES.splice(0,mac.SITES.length,{id:'local',api:'https://test.invalid'});
  return [()=>mac.resolveOn('local',media,{episode:2}), async()=>(await mac.resolve(media,{episode:2}))?.primary ?? null];
}
for (const [name,groups,want] of [
  ['未知季HD不借用其他季混合组',[['HD','S02E01']],null],
  ['隐式不吞掉后续明确集号',[['HD','第1集','第2集']],'0/2'],
  ['中文数字不猜下标',[['第十一集','第十三集']],null],
  ['中文第二集',[['第一集','第二集']],'0/1'],
  ['中文季号不混播',[['第二季第二集']],null],
  ['季集缺项不能借下标',[['S01E01','S01E03']],null],
  ['第二季不冒充第一季',[['S02E02']],null],
  ['显式第一季第二集',[['S01E02']],'0/0'],
  ['仅预告不能替代剧集',[['第2集预告']],null],
  ['无编号混入编号不能猜第2集',[['第1集','HD']],null],
  ['数字跳集不能按下标',[['01','03']],null],
  ['英文跳集不能按下标',[['EP01','EP03']],null],
  ['英文准确集号优先',[['HD','HD'],['Episode 02']],'1/0'],
  ['不把清晰度当集号',[['720P','1080P']],'0/1'],
  ['缺第2集不能播第3集',[['第1集','第3集']],null],
  ['后组准确编号优先于顺序猜测',[['HD','高清'],['第2集']],'1/0'],
  ['明确缺集时查下一组',[['第1集','第3集'],['第2集']],'1/0'],
  ['无编号正片按顺序选择',[['HD','高清']],'0/1'],
  ['混合正片预告不能误选预告',[['第1集','第2集预告'],['第2集']],'1/0'],
  ['乱序编号不受位置影响',[['第2集','第1集']],'0/0']
]) test(name,async()=>{
  for(const run of resolver(groups)){
    const result=await run();
    assert.equal(result?.url??null,want?'https://test.invalid/'+want+'.m3u8':null);
  }
});

test('duplicate explicit episodes do not inflate count and trailer does not occupy slot',()=>{
 const window={};vm.runInNewContext(source,{window,URL});
 const mac=window.LiteFlixMac;
 const a=mac.splitEpisodes('第1集$https://test.invalid/a.m3u8#第1集$https://test.invalid/b.m3u8');
 assert.equal(a.length,1);
 const b=mac.splitEpisodes('预告$https://test.invalid/a.m3u8#正片$https://test.invalid/b.m3u8');
 assert.equal(b.length,1);assert.equal(b[0].n,1);assert.equal(b[0].label,'正片');
 assert.equal(mac.splitEpisodes('第十一集$https://test.invalid/a.m3u8')[0].n,11);
});

test('explicit first episode survives earlier unnumbered duplicate',()=>{
 const window={};vm.runInNewContext(source,{window,URL});
 const e=window.LiteFlixMac.splitEpisodes('HD$https://test.invalid/a.m3u8#第1集$https://test.invalid/b.m3u8');
 assert.ok(e.some(x=>x.numberExplicit&&x.n===1));
});

for (const [name,labels,total,type,category] of [
 ['首季两集不受第二季99影响',['S01E01','S01E02','S02E99'],2,'tv'],
 ['跨季最大编号不进入首季',['S01E01','S01E03','S02E90'],3,'tv'],
 ['隐式不扩大显式范围',['第1集','HD','高清'],1,'movie'],
 ['单集首季不误判电影',['S01E01','S02E01'],1,'tv'],
 ['分类保留连载首集类型',['第1集'],1,'tv','国产剧'],
 ['电影多清晰度保持电影',['HD','高清'],2,'movie','电影'],
 ['无编号兼容顺序集数',['HD','高清'],2,'tv'],
 ['同一集无季号与首季号不叠加',['第1集','S01E01','S01E03'],3,'tv']
]) test(name,async()=>{
 const window={};
 const vod={vod_id:1,vod_name:'回归样片',vod_year:2026,type_name:category,
  vod_play_url:labels.map((label,i)=>label+'$https://test.invalid/'+i+'.m3u8').join('#')};
 const fetch=async()=>({ok:true,text:async()=>JSON.stringify({list:[vod]})});
 vm.runInNewContext(source,{window,fetch,setTimeout,clearTimeout,AbortController,URL});
 const mac=window.LiteFlixMac;
 const site={id:'local',api:'https://test.invalid'};
 mac.SITES.splice(0,mac.SITES.length,site);
 const hit=mac.toOnlineHit(site,vod);
 assert.equal(hit.episodes,total);assert.equal(hit.type,type);
 const media={key:'fixture',name:vod.vod_name,type,year:2026};
 const selected=await mac.resolveOn('local',media,{season:1,episode:1});
 assert.equal(selected.total,total);
 assert.equal((await mac.resolve(media,{season:1,episode:1})).primary.total,total);
 if(labels.includes('S02E90')) {
  assert.equal((await mac.resolveOn('local',media,{season:2,episode:90})).total,90);
  assert.equal(await mac.resolveOn('local',media,{season:1,episode:2}),null);
 }
});
