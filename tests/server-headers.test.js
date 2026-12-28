import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { serve } from '../scripts/server.mjs';
import { testOrigin } from './browser-sandbox.js';

test('protect application, assets, HEAD and errors without enabling HSTS on localhost', async t => {
  const server = createServer(serve).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  for (const [method, path, status] of [
    ['GET', '/', 200], ['GET', '/src/app.js', 200], ['HEAD', '/src/styles.css', 200],
    ['GET', '/manifest.webmanifest', 200], ['GET', '/missing', 404], ['POST', '/', 405],
  ]) {
    const response = await fetch(testOrigin(server.address()) + path, { method });
    assert.equal(response.status, status);
    const h = response.headers;
    assert.equal(h.get('x-content-type-options'), 'nosniff');
    assert.equal(h.get('x-frame-options'), 'DENY');
    assert.equal(h.get('referrer-policy'), 'no-referrer');
    assert.equal(h.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
    assert.equal(h.has('strict-transport-security'), false);
    const rules = h.get('content-security-policy').split('; ');
    for (const key of ['default-src', 'frame-ancestors', 'object-src', 'base-uri', 'form-action',
      'connect-src', 'script-src-attr']) assert.ok(rules.includes(key + " 'none'"), key);
    assert.ok(rules.includes("worker-src 'self'"));
    assert.ok(rules.includes("manifest-src 'self'"));
    for (const rule of ["script-src 'self'", "style-src 'self'", "style-src-attr 'unsafe-inline'", "img-src 'self' data:"]) {
      assert.ok(rules.includes(rule), rule);
    }
    assert.equal(rules.length, 13);
    await response.arrayBuffer();
  }
});

test('the linked manifest opens the Russian journal at the origin root in standalone mode', async t => {
  const server = createServer(serve).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = testOrigin(server.address());
  const html = await (await fetch(origin)).text();
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  const response = await fetch(origin + '/manifest.webmanifest');
  assert.equal(response.headers.get('content-type'), 'application/manifest+json; charset=utf-8');
  const manifest = await response.json();
  assert.equal(manifest.id, '/');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.lang, 'ru');
  assert.equal(manifest.short_name, 'Нырок');
  assert.ok(html.includes(`<title>${manifest.name}</title>`));
  assert.ok(html.includes(`name="description" content="${manifest.description}"`));
  assert.ok(html.includes(`name="theme-color" content="${manifest.theme_color}"`));
  assert.equal(manifest.background_color, '#F3EFE4');
  assert.deepEqual(manifest.icons.map(icon => [icon.sizes, icon.purpose, icon.type]), [
    ['192x192', 'any', 'image/png'], ['512x512', 'any', 'image/png'], ['512x512', 'maskable', 'image/png'],
  ]);
  assert.equal(new Set(manifest.icons.map(icon => icon.src)).size, 3);
  assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="\/src\/apple-touch-icon\.png">/);
  for (const { src, sizes } of [...manifest.icons, { src: '/src/apple-touch-icon.png', sizes: '180x180' }]) {
    const image = await fetch(origin + src);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await image.arrayBuffer());
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes);
  }
});
