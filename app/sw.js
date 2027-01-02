const CACHE='liteflix-shell-v46';
const FILES=['./','./index.html','./manifest.webmanifest','./icon.svg','./library.js','./store.js','./remote.js','./app.js','./vod-quality.js','./playback-resume.js','./playback-recovery.js','./catalog-data.js','./settings.js','./source-lines.js','./health.js','./hls.min.js','./mac-source.js','./live.js'];
self.addEventListener('install', e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate', e=>{e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('liteflix-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch', e=>{
 const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==self.location.origin)return;
 e.respondWith(r.mode==='navigate'?fetch(r).catch(()=>caches.open(CACHE).then(c=>c.match('./index.html'))):caches.open(CACHE).then(c=>c.match(r)).then(hit=>hit||fetch(r)));
});
