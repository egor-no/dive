import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { temporaryProfile, testOrigin, verifyPage } from './browser-sandbox.js';

test('browser sandbox refuses reserved ports and non-loopback addresses without connecting', () => {
  for (const port of [0, 80, 4173, 4174, 4175, 65536]) {
    assert.throws(() => testOrigin({ address: '127.0.0.1', port }), /Unsafe/);
  }
  assert.throws(() => testOrigin({ address: '0.0.0.0', port: 54321 }), /Unsafe/);
});

test('browser sandbox requires the same origin, launch token, automated browser and top-level page', () => {
  const origin = testOrigin({ address: '127.0.0.1', port: 54321 });
  const token = randomUUID();
  const page = { location: new URL(origin + '/?run=' + token), navigator: { webdriver: true } };
  page.top = page;
  verifyPage(origin, token, page);
  assert.throws(() => verifyPage(origin, randomUUID(), page), /Unverified/);
  assert.throws(() => verifyPage(origin + '0', token, page), /Unverified/);
  page.navigator.webdriver = false;
  assert.throws(() => verifyPage(origin, token, page), /Unverified/);
  page.navigator.webdriver = true;
  page.top = {};
  assert.throws(() => verifyPage(origin, token, page), /Unverified/);
});

test('cleanup refuses a different owner even inside a freshly allocated test directory', async () => {
  const profile = await temporaryProfile();
  const owner = join(profile.path, '.nyrok-owner');
  const original = await readFile(owner);
  try {
    await assert.rejects(profile.verify(true), /ENOENT/);
    await writeFile(owner, 'different');
    await assert.rejects(profile.dispose(), /ownership/);
    assert.equal(await readFile(owner, 'utf8'), 'different');
  } finally {
    await writeFile(owner, original);
    await profile.dispose();
  }
});
