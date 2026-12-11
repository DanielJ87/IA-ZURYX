const CACHE_NAME = "zurix-ia-12.0.0";
const APP_FILES = ["./","./index.html","./api-config.js","./evolucion.js","./manifest.webmanifest","./assets/zurix-bienvenida.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE_NAME).then(c=>c.addAll(APP_FILES)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(k=>k.startsWith("zurix-ia-")&&k!==CACHE_NAME).map(k=>caches.delete(k)));await self.clients.claim()})())});
self.addEventListener("fetch",e=>{const r=e.request,u=new URL(r.url);if(r.method!=="GET"||u.pathname.includes("/api/")||u.origin!==self.location.origin)return;e.respondWith((async()=>{try{const res=await fetch(r);if(res.ok){const c=await caches.open(CACHE_NAME);c.put(r,res.clone())}return res}catch{return(await caches.match(r))||Response.error()}})())});
