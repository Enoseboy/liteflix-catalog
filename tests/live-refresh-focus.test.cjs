'use strict';
const {readFileSync}=require('node:fs'),test=require('node:test'),a=require('node:assert/strict'),vm=require('node:vm');
const src=readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
function setup(active) {
 const focus=[];let writes=0;const win={scrollX:0,scrollY:168,scrollTo(o){this.scrollY=o.top;this.scrollX=o.left}};const buttons=[{dataset:{act:'lvgroup',g:'全部'},classList:{contains:()=>true},focus:o=>focus.push(['全部',o.preventScroll])},{dataset:{act:'live',channelKey:'keep'},focus:o=>focus.push(['keep',o.preventScroll])}];
 const view={contains:e=>!!e?.inside,scrollTop:38,querySelectorAll:()=>buttons,querySelector:()=>buttons[0],set innerHTML(v){writes++;this.scrollTop=0;win.scrollY=0;}};
 const block=src.match(/  function patchLiveDirectory\([\s\S]*?\n  \}/);a.ok(block,'directory patch helper');const f=vm.runInNewContext("let liveDirectoryMarkup='old';"+block[0]+";patchLiveDirectory",{document:{activeElement:active},window:win});
 return {go:v=>f(view,v),focus,view,win,writes:()=>writes};
}
test('unchanged live cache does not replace the rows or lose an in-progress interaction',()=>{const z=setup({inside:true,dataset:{act:'live',channelKey:'keep'}});a.equal(z.go('old'),false);a.equal(z.writes(),0);a.deepEqual(z.focus,[])});
test('changed live list keeps scroll and relocates keyboard focus by channel identity',()=>{const z=setup({inside:true,dataset:{act:'live',channelKey:'keep'}});a.equal(z.go('new'),true);a.equal(z.writes(),1);a.equal(z.view.scrollTop,38);a.equal(z.win.scrollY,168);a.deepEqual(z.focus,[['keep',true]]);z.go('new');a.equal(z.writes(),1)});
test('removed focused item falls back to current group; outside focus is never stolen',()=>{const z=setup({inside:true,dataset:{act:'live',channelKey:'removed'}});z.go('new');a.deepEqual(z.focus,[['全部',true]]);const o=setup({inside:false,dataset:{act:'live',channelKey:'keep'}});o.go('new');a.deepEqual(o.focus,[])});

