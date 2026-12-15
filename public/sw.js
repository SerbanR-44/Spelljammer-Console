const CACHE = 'spelljammer-v6150-full-enemy-attacks-dm-blackhole-zero-planets';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async()=>{for(const key of await caches.keys())if(key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  event.respondWith((async()=>{
    try {
      const response = await fetch(event.request, {cache:'no-store'});
      const cache = await caches.open(CACHE);
      if (response.ok) cache.put(event.request, response.clone());
      return response;
    } catch {
      return (await caches.match(event.request)) || (await caches.match('/')) || new Response('Offline', {status:503});
    }
  })());
});
