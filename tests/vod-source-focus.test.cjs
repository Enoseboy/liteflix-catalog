'use strict';
const {readFileSync}=require('node:fs'),test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const src=readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
test('selection stays in the source list only if it was already there',()=>{
 const block=src.match(/  function restoreSourceFocus\([\s\S]*?\n  \}/);
 assert.ok(block);
 const fn=vm.runInNewContext(block[0]+';restoreSourceFocus');
 let count=0;
 const box={querySelectorAll:()=>[{dataset:{act:'src',id:'b'}},{dataset:{act:'src',id:'a'},focus(opts){assert.ok(opts.preventScroll);count++;}}]};
 fn(box,null);fn(box,{act:'src',id:'missing'});assert.equal(count,0);
 fn(box,{act:'src',id:'a'});assert.equal(count,1);
});
