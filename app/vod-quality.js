/* Session-only VOD observations: metadata matches never count as playback. */
(function (global) {
  'use strict';
  function create({now = () => Date.now(), cooldown = 60000, ttl = 1800000, limit = 128} = {}) {
    const scopes = new Map();
    const key = (m,c) => JSON.stringify([String(m.key),m.type,Number(c.season),Number(c.episode)]);
    function bucket(m,c,write) {
      const k=key(m,c), time=now();
      for(const [id,b] of scopes) if(time-b.at>=ttl) scopes.delete(id);
      let b=scopes.get(k);
      if(!b&&write) { b={at:time,manual:null,sites:new Map()}; scopes.set(k,b); }
      if(b&&write) { b.at=time; scopes.delete(k); scopes.set(k,b); }
      while(scopes.size>limit) scopes.delete(scopes.keys().next().value);
      return b;
    }
    function record(m,c,id) {
      const b=bucket(m,c,true); let r=b.sites.get(id);
      if(!r) { r={successes:0,startupMs:null,until:0}; b.sites.set(id,r); }
      while(b.sites.size>32)b.sites.delete(b.sites.keys().next().value);
      return r;
    }
    return {
      confirmed(m,c,id,ms) {
        const r=record(m,c,id); r.successes=Math.min(100,r.successes+1); r.until=0;
        if(Number.isFinite(ms)&&ms>=0)r.startupMs=r.startupMs===null?ms:r.startupMs*0.5+ms*0.5;
      },
      failed(m,c,id) { record(m,c,id).until=now()+cooldown; },
      select(m,c,id) { bucket(m,c,true).manual=id; },
      preferred(m,c) { return bucket(m,c,false)?.manual || null; },
      snapshot(m,c,id) { const r=bucket(m,c,false)?.sites.get(id); return r?{...r}:null; },
      order(m,c,items) {
        const b=bucket(m,c,false), time=now();
        return items.map((value,i)=>({value,i,r:b?.sites.get(value.site?.id||value.id)})).sort((a,z)=>{
          const af=Number((a.r?.until||0)>time), zf=Number((z.r?.until||0)>time);
          if(af!==zf)return af-zf;
          const ok=Number(!!z.r?.successes)-Number(!!a.r?.successes);
          return ok || ((a.r?.startupMs??Infinity)-(z.r?.startupMs??Infinity)) || a.i-z.i;
        }).map(x=>x.value);
      }
    };
  }
  global.LiteFlixVodQuality = {create};
})(typeof window !== 'undefined' ? window : globalThis);
