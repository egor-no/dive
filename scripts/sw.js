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

const switchLock = 'nyrok:static-version';
const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });
let retired;

// Capture only old versions at activation. A later installation may already
// be writing another cache when the new document reports that it has loaded.
async function cleanUp() {
  const old = retired;
  if (!old || (await windows()).some(client => old.clients.has(client.id)) || retired !== old) return;
  retired = null;
  await Promise.all(old.names.map(name => caches.delete(name)));
}

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = (await caches.keys()).filter(name => name.startsWith(prefix) && name !== current);
    retired = { names, clients: new Set((await windows()).map(client => client.id)) };
    await cleanUp();
  })());
});

async function complete() {
  if (!await caches.has(current)) return false;
  const cache = await caches.open(current);
  const urls = new Set((await cache.keys()).map(request => request.url));
  return [...assets.keys()].every(url => urls.has(url));
}

self.addEventListener('message', event => {
  const { data, source, ports: [port] } = event;
  if (data === 'nyrok:loaded') {
    event.waitUntil(cleanUp());
    return;
  }
  if (!port || source?.type !== 'window' || !['nyrok:check', 'nyrok:apply'].includes(data?.command)) return;
  event.waitUntil((async () => {
    if (!self.registration.active || self.serviceWorker.state !== 'installed' || !await complete()) return 'unavailable';
    if (data.command === 'nyrok:check') return 'ready';
    if (!navigator.locks) return 'manual';
    return navigator.locks.request(switchLock, { ifAvailable: true }, async lock => {
      if (!lock) return 'close-tabs';
      const clients = await windows();
      if (clients.length !== 1 || clients[0].id !== source.id) return 'close-tabs';
      // A delayed message must not outlive the page's confirmation timeout.
      if (self.serviceWorker.state !== 'installed' || !(Date.now() < data.expires)) return 'unavailable';
      await self.skipWaiting();
      return 'accepted';
    });
  })().then(result => port.postMessage(result), () => port.postMessage('unavailable')));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  // A hash route selects a view in the same document. Keep query strings
  // (including ?dev) and all non-navigation URLs subject to exact matching.
  const asset = assets.get(request.mode === 'navigate' ? request.url.split('#', 1)[0] : request.url);
  if (!asset || request.method !== 'GET' || request.headers.has('range')) return;
  const respond = async () => {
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
  };
  if (request.mode !== 'navigate' || !navigator.locks || !event.resultingClientId) {
    event.respondWith(respond());
    return;
  }
  // Do not let a navigation slip between counting windows and switching.
  // Keep the shared lock until the incoming document is visible to matchAll.
  let deliver;
  event.respondWith(new Promise(resolve => { deliver = resolve; }));
  event.waitUntil(navigator.locks.request(switchLock, { mode: 'shared', ifAvailable: true }, async lock => {
    if (!lock || self.serviceWorker.state === 'redundant') {
      deliver(new Response('Нырок обновляется. Откройте страницу ещё раз.', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      }));
      return;
    }
    deliver(await respond());
    await self.clients.get(event.resultingClientId);
  }).catch(() => deliver(Response.error())));
});
