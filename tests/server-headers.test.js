import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { serve } from '../scripts/server.mjs';

test('protect application, assets, HEAD and errors without enabling HSTS on localhost', async t => {
  const server = createServer(serve).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  for (const [method, path, status] of [
    ['GET', '/', 200], ['GET', '/src/app.js', 200], ['HEAD', '/src/styles.css', 200],
    ['GET', '/missing', 404], ['POST', '/', 405],
  ]) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, { method });
    assert.equal(response.status, status);
    const h = response.headers;
    assert.equal(h.get('x-content-type-options'), 'nosniff');
    assert.equal(h.get('x-frame-options'), 'DENY');
    assert.equal(h.get('referrer-policy'), 'no-referrer');
    assert.equal(h.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
    assert.equal(h.has('strict-transport-security'), false);
    const rules = h.get('content-security-policy').split('; ');
    for (const key of ['default-src', 'frame-ancestors', 'object-src', 'base-uri', 'form-action',
      'connect-src', 'worker-src', 'manifest-src', 'script-src-attr']) assert.ok(rules.includes(key + " 'none'"), key);
    for (const rule of ["script-src 'self'", "style-src 'self'", "style-src-attr 'unsafe-inline'", "img-src 'self' data:"]) {
      assert.ok(rules.includes(rule), rule);
    }
    assert.equal(rules.length, 13);
    await response.arrayBuffer();
  }
});
