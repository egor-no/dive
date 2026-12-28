// The build prepends VERSION and INTEGRITY. Publish a complete set in one batch.
const prefix = 'nyrok-static-v1-';
const current = prefix + VERSION;
const assets = new Map(Object.entries(INTEGRITY).map(([path, integrity]) => {
  const url = new URL(path, self.location.origin).href;
  return [url, new Request(url, { integrity, cache: 'no-store', redirect: 'error', credentials: 'omit' })];
}));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(current);
    try {
      await cache.addAll([...assets.values()]);
    } catch (error) {
      // addAll is atomic. Remove only an empty cache, never a working version.
      if (!(await cache.keys()).length) await caches.delete(current);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  // Normal activation waits for the previous version's tabs to close.
  event.waitUntil(caches.keys().then(names => Promise.all(names
    .filter(name => name.startsWith(prefix) && name !== current)
    .map(name => caches.delete(name)))));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  // A hash route selects a view in the same document. Keep query strings
  // (including ?dev) and all non-navigation URLs subject to exact matching.
  const asset = assets.get(request.mode === 'navigate' ? request.url.split('#', 1)[0] : request.url);
  if (!asset || request.method !== 'GET' || request.headers.has('range')) return;
  event.respondWith((async () => {
    // /?dev itself bypasses the exact URL list. Its subresources must do so too.
    if (event.clientId && request.mode !== 'navigate') {
      const client = await self.clients.get(event.clientId);
      if (client && new URL(client.url).searchParams.has('dev')) return fetch(request);
    }
    // Never substitute a different build if storage was partially evicted.
    const cached = await caches.match(asset, { cacheName: current });
    if (cached) return cached;
    let response;
    try {
      // This request retains the build's integrity hash and omits credentials.
      response = await fetch(asset.clone());
    } catch (error) {
      if (request.mode !== 'navigate') throw error;
      return new Response('Нырок не удалось открыть. Подключитесь к сети и повторите загрузку. Данные дневника не изменены.', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    if (response.ok) {
      try { await (await caches.open(current)).put(asset, response.clone()); }
      catch { /* A full cache must not prevent a verified online launch. */ }
    }
    return response;
  })());
});
