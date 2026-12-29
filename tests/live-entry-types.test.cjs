'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),src=fs.readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
const rows=[{name:'A',url:'https://example.invalid/a',page:'p'},{name:'B',page:'p'},{name:'C',url:'u'}];
function run(input,key){const b=src.match(/  function liveEntryView\([\s\S]*?\n  \}/);a.ok(b);return vm.runInNewContext('('+b[0].trim()+')')(input,key)}
test('entry filters split connected routes from official-only rows; a dual entry counts only once',()=>{for(const [key,names] of [['direct',['A','C']],['page',['B']],['all',['A','B','C']],['bad',['A','B','C']]]){const r=run(rows,key);a.deepEqual(Array.from(r.rows,c=>c.name),names);a.deepEqual({...r.counts},{all:3,direct:2,page:1});}});
test('entry filters are local to the chosen group, including zero-result views; mark controls explicitly',()=>{const r=run(rows.slice(1,2),'direct');a.equal(r.rows.length,0);a.equal(r.counts.page,1);a.match(src,/data-act="lventry"/);a.match(src,/aria-pressed=/);a.match(src,/本分类没有站内线路/);a.match(src,/仅官网/);});
