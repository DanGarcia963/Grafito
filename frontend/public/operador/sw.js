const cache='ust-rutas-4', files=['./index.html','./viajes.js','./residuos.js','./plantilla.js','./ust.pdf'];
self.addEventListener('install',e=>e.waitUntil(caches.open(cache).then(c=>c.addAll(files)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(Promise.all([self.clients.claim(),caches.delete('ust-rutas-3')])));
self.addEventListener('fetch',e=>{
 if(e.request.method==='GET'&&files.some(x=>new URL(x,self.location.href).href===e.request.url))
 e.respondWith(fetch(e.request).then(r=>{if(!r.ok)throw Error();return r}).catch(()=>caches.match(e.request,{cacheName:cache})));
});
