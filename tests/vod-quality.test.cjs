const test=require('node:test');
const assert=require('node:assert/strict');
require('../app/vod-quality.js');
const m={key:'a',type:'tv'},c={season:1,episode:1};
const rows=['X','Y'].map(id=>({site:{id}}));
const ids=x=>x.map(v=>v.site.id);
test('quality ranking is stable, isolates films and episodes and never mutates candidates',()=>{
  const q=global.LiteFlixVodQuality.create();
  assert.deepEqual(ids(q.order(m,c,rows)),['X','Y']);
  q.confirmed(m,c,'Y',1000);
  assert.deepEqual(ids(q.order(m,c,rows)),['Y','X']);
  for(const [media,ctx] of [[{...m,key:'b'},c],[m,{...c,episode:2}],[m,{...c,season:2}]])
    assert.deepEqual(ids(q.order(media,ctx,rows)),['X','Y']);
  assert.deepEqual(ids(rows),['X','Y']);
});
test('fatal cooldown expires and actual recovery clears it; startup speed breaks confirmed ties',()=>{
  let t=100;const q=global.LiteFlixVodQuality.create({now:()=>t});
  q.confirmed(m,c,'Y',1000);q.confirmed(m,c,'X',2000);
  assert.deepEqual(ids(q.order(m,c,rows)),['Y','X']);
  q.failed(m,c,'Y');assert.deepEqual(ids(q.order(m,c,rows)),['X','Y']);
  t+=60000;assert.deepEqual(ids(q.order(m,c,rows)),['Y','X']);
  q.failed(m,c,'Y');q.confirmed(m,c,'Y',500);
  assert.deepEqual(ids(q.order(m,c,rows)),['Y','X']);
});
test('manual preference is scoped, observations expire and memory has a hard bound',()=>{
  let t=0;const q=global.LiteFlixVodQuality.create({now:()=>t,limit:2,ttl:100});
  q.select(m,c,'X');q.failed(m,c,'X');assert.equal(q.preferred(m,c),'X');
  assert.equal(q.preferred(m,{...c,episode:2}),null);
  for(const key of ['b','d'])q.confirmed({...m,key},c,'Y',1);
  assert.equal(q.snapshot(m,c,'X'),null);
  t=100;assert.equal(q.snapshot({...m,key:'d'},c,'Y'),null);
  const fresh=global.LiteFlixVodQuality.create();assert.equal(fresh.preferred(m,c),null);
});
