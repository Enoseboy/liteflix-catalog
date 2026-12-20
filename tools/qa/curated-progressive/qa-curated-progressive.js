'use strict';
const video=document.getElementById('video'), result=document.getElementById('out'), run=document.getElementById('run');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function note(s) { result.textContent += '\n'+s; }
async function until(fn, step, ms=11000) {
  const untilAt=performance.now()+ms;
  while(performance.now()<untilAt) {
    if(video.error) throw new Error(step+' error='+video.error.code);
    if(fn()) return;
    await delay(100);
  }
  throw new Error(step+' timed out');
}
run.addEventListener('click', async ()=>{
  run.disabled=true;
  result.textContent='已开始';
  if(typeof video.requestVideoFrameCallback!=='function'){
    note('INCOMPLETE: 无视频帧回调，未证实出画'); run.disabled=false; return;
  }
  video.src='/qa-curated-file.webm';
  let frames=0, last=0, callbackId, stopped=false;
  const frame=(_t, m)=>{frames++; last=m.mediaTime; if(!stopped)callbackId=video.requestVideoFrameCallback(frame);};
  callbackId=video.requestVideoFrameCallback(frame);
  try {
    const p=video.play();
    if(p) p.catch(()=>{});
    await until(()=>frames>0 && video.currentTime>=1 && video.videoWidth>0 && !video.paused, 'initial decoded frame');
    note('START '+video.videoWidth+'x'+video.videoHeight+' t='+video.currentTime.toFixed(2));
    if(!Number.isFinite(video.duration)||video.duration<100)throw new Error('duration too short or unknown');
    const first=frames;
    video.currentTime=60;
    await until(()=>!video.seeking && frames>first && last>=60 && video.currentTime>=60.25,'post-seek decoded frame');
    note('SEEK '+video.currentTime.toFixed(2));
    video.pause(); const point=video.currentTime;
    await delay(850);
    if(!video.paused||Math.abs(video.currentTime-point)>.1)throw new Error('playhead drift while paused');
    note('PAUSE '+point.toFixed(2));
    const before=frames, resume=video.play();
    if(resume)resume.catch(()=>{});
    await until(()=>!video.paused && frames>before && last>=point && video.currentTime>=point+.25 && video.currentTime<=point+4, 'resume decoded frame');
    note('RESUME '+video.currentTime.toFixed(2));
    note('PASS: 起播、跳转和暂停恢复；未验收音轨、字幕或长播');
  }catch(err){note('FAIL: '+err.message);}
  finally {
    stopped=true;video.cancelVideoFrameCallback?.(callbackId);video.pause();
    video.removeAttribute('src'); video.load();run.disabled=false;
  }
});
