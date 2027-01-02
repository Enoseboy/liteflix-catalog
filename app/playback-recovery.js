/* Bounded media retries for the active player. Does not classify networks. */
(function (global) {
  'use strict';
  const startup = {direct:8000, web:12000, live:10000};
  const same = [2000,5000,10000];
  const delays = [2000,5000,10000,20000,30000,60000];
  // The hold gate uses only the contiguous native range at the playhead.
  function bufferAhead(ranges, at){
    if(!Number.isFinite(at)||at<0)return 0;
    try{
      for(let i=0;i<ranges.length;i++){
        const start=ranges.start(i),end=ranges.end(i);
        if(start<=at+0.08&&end>=at)return Math.max(0,end-at);
      }
    }catch(_){}
    return 0;
  }
  function vodBufferGoal(elapsed,duration,at){
    const target=elapsed<3000?1.5:6;
    return Number.isFinite(duration)&&Number.isFinite(at)?
      Math.min(target,Math.max(0,Math.round((duration-at)*1000)/1000)):target;
  }
  function vodBufferReady(ahead,goal,duration,at){
    if(!(goal>0)||!Number.isFinite(ahead))return false;
    if(ahead>=goal)return true;
    // MediaSource may end a finite last fragment a few microseconds short of duration.
    const remaining=duration-at;
    return Number.isFinite(remaining)&&remaining>0&&remaining<=goal+0.01&&ahead+0.01>=goal;
  }
  function vodHeldBuffer(ranges,duration,at,readyState){
    const ahead=bufferAhead(ranges,at);
    const goal=vodBufferGoal(3000,duration,at);
    return {seconds:ahead.toFixed(1),ready:readyState>=2&&vodBufferReady(ahead,goal,duration,at)};
  }
  function create({mode,events,onStart,onAbandon=()=>{},onWait=()=>{},onMetric=()=>{},
    autoFallback=true,onlineDelay=0,onBlocked=()=>{},
    clock={now:Date.now,set:(...a)=>setTimeout(...a),clear:(id)=>clearTimeout(id)}}) {
    if (mode!=='vod'&&mode!=='live') throw new TypeError('mode');
    let active=true, listening=false, timer=null, attempt=null, serial=0, wait=null;
    let choices=[], preferred=null, failedFrom=null, liveCurrent=null, point=null;
    let tried=new Set(), switches=0, retries=0, waitStep=0, failedAt=null, manual=false;
    let held=false, heldFailure=null;
    const current = token => active && attempt?.token===token;
    function cancel(){if(timer)clock.clear(timer.handle);timer=null;}
    function after(ms,fn){
      cancel();
      const ticket={};timer=ticket;
      ticket.handle=clock.set(()=>{if(timer===ticket&&active){timer=null;fn();}},ms);
    }
    function discard(reason){cancel();const previous=attempt;attempt=null;if(previous)onAbandon(previous.token,reason);}
    function begin(line,reason){
      if(!active||!line)return;
      discard();
      if(!active)return;
      wait=null;
      const token=++serial;
      attempt={token,line,armed:false,advanced:false,webLoaded:false,at:clock.now()};
      tried.add(line.key);
      if(mode==='live')liveCurrent=line;
      try{
        const task=onStart({token,line,reason,checkpoint:line.kind==='direct'?point:null});
        task?.catch?.(()=>fail(token));
      }catch(_){fail(token);}
      return token;
    }
    function arm(token){
      if(held||!current(token)||attempt.armed||attempt.advanced||attempt.webLoaded)return false;
      attempt.armed=true;after(startup[attempt.line.kind],()=>fail(token,'startup-timeout'));return true;
    }
    function disarm(token){if(current(token)){if(!wait?.reconnecting)cancel();attempt.armed=false;}}
    function again(why){
      if(!active||!preferred)return;
      tried=new Set();switches=0;retries=0;
      if(why==='manual-retry')waitStep=0;
      if(why==='scheduled-retry'){switches=mode==='live'?3:2;if(mode==='live')retries=same.length;}
      return begin(mode==='live'||manual||why==='online'?preferred:failedFrom||preferred,why);
    }
    function waiting(kind,delay,reason,fn){
      const value={kind,delay,reason};wait=value;onWait(value);
      if(active&&wait===value)after(delay,fn);
    }
    function canSwitch(token){
      return current(token)&&!held&&!manual&&mode==='vod'&&autoFallback==='direct'&&
        attempt.line.kind==='direct'&&switches<2&&choices.some(x=>x.kind==='direct'&&!tried.has(x.key));
    }
    function fail(token,reason='fatal'){
      if(!current(token))return false;
      if(held){heldFailure={token,reason};return false;}
      const line=attempt.line;
      if(mode==='vod'&&(!autoFallback||(autoFallback==='direct'&&!canSwitch(token)))){
        if(wait?.kind==='blocked')return false;
        disarm(token);
        wait={kind:'blocked',reason};
        onBlocked({token,line,reason});
        return true;
      }
      failedFrom=line;
      if(failedAt===null&&line.kind!=='web')failedAt=clock.now();
      discard(reason);
      if(!active)return true;
      if(mode==='live'&&retries<same.length){
        waiting('same-channel',same[retries++],reason,()=>begin(line,'same-channel-retry'));
        return true;
      }
      const next=choices.find(x=>!tried.has(x.key)&&(autoFallback!=='direct'||x.kind==='direct'));
      if(next&&switches<(mode==='live'?3:2)){
        switches++;retries=0;
        const why=mode==='live'?'live-fallback':reason==='fatal'?'fatal-fallback':reason==='stall'?'stall-fallback':'startup-fallback';
        begin(next,why);
      } else waiting('exhausted',delays[Math.min(waitStep++,delays.length-1)],reason,()=>again('scheduled-retry'));
      return true;
    }
    function progressed(token,checkpoint){
      if(!current(token)||attempt.line.kind==='web')return false;
      if(attempt.line.kind==='direct'&&checkpoint!=null)point=checkpoint;
      if(held&&mode==='vod'&&autoFallback!==true){
        heldFailure=null;
        attempt.onlineWhileHeld=false;
      }
      if(wait?.kind==='blocked'){cancel();wait=null;}
      if(!attempt.advanced){
        attempt.advanced=true;cancel();
        const now=clock.now(), recoveryMs=failedAt===null?null:now-failedAt;
        failedAt=null;retries=0;waitStep=0;
        onMetric({kind:'first-confirmed-progress',startupMs:now-attempt.at,recoveryMs});
      }
      return true;
    }
    function clearProgress(token){if(!current(token)||attempt.line.kind!=='direct')return false;point=null;return true;}
    function loadedWeb(token){if(!current(token)||attempt.line.kind!=='web')return false;attempt.webLoaded=true;if(wait?.kind==='blocked')wait=null;cancel();return true;}
    function online(){
      if(!active)return;
      if(held){
        // Coalesce reconnects on this attempt only. Replacing or closing it discards the signal.
        if(mode==='vod'&&autoFallback!==true&&attempt?.line.kind==='direct')attempt.onlineWhileHeld=true;
        return;
      }
      if(wait?.kind==='same-channel'&&liveCurrent)begin(liveCurrent,'online');
      else if(wait?.kind==='exhausted')again('online');
      else if(wait?.kind==='blocked'&&attempt){
        if(!onlineDelay||attempt.line.kind!=='direct')return begin(attempt.line,'online');
        // Network signals can precede usable media. Bound the delay from the first signal.
        if(wait.reconnecting)return;
        wait.reconnecting=true;
        const blocked=wait, {token,line}=attempt;
        after(onlineDelay,()=>{
          if(!held&&current(token)&&wait===blocked)begin(line,'online');
        });
      }
    }
    function choose(lines,choice,{manual:user=false,keepCheckpoint=false,checkpoint}={}){
      if(!active)return;
      if(!Array.isArray(lines)||!choice||lines.some(x=>!x||typeof x.key!=='string'||(mode==='live'?x.kind!=='live':!['direct','web'].includes(x.kind)))||
         new Set(lines.map(x=>x.key)).size!==lines.length||!lines.some(x=>x.key===choice.key))
        throw new TypeError('eligible and unique lines required; page-only live channels belong outside the controller');
      choices=lines.slice();preferred=choices.find(x=>x.key===choice.key);manual=user;failedFrom=null;failedAt=null;
      held=false;heldFailure=null;tried=new Set();switches=0;retries=0;waitStep=0;
      if(!keepCheckpoint)point=null;if(checkpoint!==undefined)point=checkpoint;
      if(!listening&&events){events.addEventListener('online',online);listening=true;}
      return begin(preferred,manual?'manual':'initial');
    }
    function hold(){
      if(!active||held)return;
      if(wait?.reconnecting){
        wait.reconnecting=false;
        attempt.onlineWhileHeld=true;
      }
      held=true;cancel();
    }
    function release(){
      if(!active||!held)return;
      held=false;const pending=heldFailure;heldFailure=null;
      if(pending&&current(pending.token))fail(pending.token,pending.reason);
      else if(attempt?.armed&&!attempt.advanced){attempt.armed=false;arm(attempt.token);}
      else if(wait?.kind==='exhausted')after(wait.delay,()=>again('scheduled-retry'));
      else if(wait?.kind==='same-channel')after(wait.delay,()=>begin(liveCurrent,'same-channel-retry'));
      if(attempt?.onlineWhileHeld){
        attempt.onlineWhileHeld=false;
        if(wait?.kind==='blocked')online();
      }
    }
    function close(){
      if(!active)return;
      active=false;wait=null;point=null;discard();
      if(listening)events.removeEventListener('online',online);listening=false;
    }
    return {choose,current,canSwitch,arm,disarm,fail,progressed,clearProgress,loadedWeb,hold,release,close,
      retry:()=>active&&wait&&!held?(wait.kind==='blocked'&&attempt?begin(attempt.line,'manual-retry'):again('manual-retry')):undefined};
  }
  const api={create,bufferAhead,vodBufferGoal,vodBufferReady,vodHeldBuffer};
  if(typeof module==='object'&&module.exports)module.exports=api;else global.LiteFlixRecovery=api;
})(typeof window==='undefined'?globalThis:window);
