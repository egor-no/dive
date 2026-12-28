import './verified-environment.js';

// Exercise the production registration on a fresh origin. Use the same
// image channel as the CSP check, without relaxing connect-src.
window.addEventListener('load', async () => {
  const result = { name: 'Production worker activates and caches only the complete static build' };
  try {
    const registration = await navigator.serviceWorker.ready;
    if (registration.scope !== location.origin + '/' || registration.active?.scriptURL !== location.origin + '/sw.js') {
      throw new Error('Unexpected worker registration');
    }
    const names = await caches.keys();
    if (names.length !== 1 || !/^nyrok-static-v1-[a-f0-9]{64}$/.test(names[0])) throw new Error('Unexpected cache');
    const cache = await caches.open(names[0]);
    const urls = (await cache.keys()).map(request => request.url).sort();
    const expected = JSON.parse(document.querySelector('meta[name="test-assets"]').content)
      .map(path => location.origin + path).sort();
    if (JSON.stringify(urls) !== JSON.stringify(expected)) throw new Error('Wrong cached files');
    const html = await (await cache.match('/')).text();
    if (!html.includes('/src/register-sw.js') || html.includes('test-assets')) throw new Error('Wrong cached HTML');
    const manifest = await (await cache.match('/manifest.webmanifest')).json();
    for (const path of [...manifest.icons.map(icon => icon.src), '/src/apple-touch-icon.png',
      '/src/rhythm-due.webp', '/src/rhythm-today.webp', '/src/nyrok-logo.svg']) {
      if (!(await cache.match(path))?.ok) throw new Error('Missing ' + path);
    }
  } catch (error) { result.error = String(error); }
  new Image().src = '/results?' + encodeURIComponent(JSON.stringify([result]));
});
