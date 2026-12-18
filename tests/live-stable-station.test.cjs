'use strict';
const test=require('node:test'),a=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8').replace(/\r/g,'');
const row=(name,url,group='Local')=>({name,group,url});
function setup(){const b=src.match(/  function liveKeyOf\([\s\S]*?\n  \}[\s\S]*?  function locateLiveChannel\([\s\S]*?\n  \}/);a.ok(b,'stable live selection helpers');return vm.runInNewContext(b[0]+';locateLiveChannel')}
test('refresh prepending a channel relocates the selected station, not its previous slot',()=>{const f=setup(),x=row('A','a'),y=row('B','b');a.equal(f([row('NEW','n'),x,y],x),1);a.equal(f([row('B','b'),row('A','a2')],x),1);a.equal(f([row('A','a','Other')],x),-1)});
test('ambiguous duplicate names use a matching source only; deletion never selects the first card',()=>{const f=setup();let x=row('A','u');a.equal(f([row('A','a'),x],x),1);a.equal(f([row('A','a'),row('A','b')],x),-1);a.equal(f([row('B','u')],x),-1);a.equal(f([x],null),-1)});
test('list sheet highlight, browser and next/previous actions are not addressed by previous channel index',()=>{a.doesNotMatch(src,/all\[state\.liveCh\]|liveAll\(\)\[state\.liveCh\]|Number\(state\.liveCh\)/);a.match(src,/state\.liveSelection = ch/);a.match(src,/state\.liveSelection = null/)});

