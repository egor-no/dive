import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { sandbox } from './offline-browser.js';

const browser = process.env.NYROK_TEST_BROWSER;
const isolated = { skip: !browser && 'Set NYROK_TEST_BROWSER for isolated PWA tests' };
const raw = await readFile(new URL('./stable-v4.json', import.meta.url), 'utf8');
test.before(() => {
  if (browser) execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build.mjs', import.meta.url))]);
});

async function setup(t, withoutPrompt = false) {
  const page = await sandbox(t, browser);
  await page.run(text => localStorage.setItem('nyrok.workouts.v1', text), raw);
  await page.open({ controlled: false });
  await page.until('(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated")()', 'worker');
  await page.newTab();
  if (withoutPrompt) await page.suppressInstallPrompt();
  await page.open();
  return page;
}

test('PWA settings: real manifest diagnostics, StorageManager and offline diary', isolated, async t => {
  const page = await setup(t);
  const info = await page.installationInfo();
  assert.ok(info.url.endsWith('/manifest.webmanifest'));
  assert.deepEqual(info.errors, []);
  t.diagnostic('Installability: ' + JSON.stringify(info.installabilityErrors));
  const actual = await page.run(async () => {
    const before = await navigator.storage.persisted();
    const estimate = await navigator.storage.estimate();
    document.querySelector('[data-action="settings"]').click();
    return { before, bytes: estimate.usage };
  });
  await page.until('document.querySelector("#device-storage [role=status]").textContent.includes("хранение")', 'status');
  if (actual.bytes > 0) await page.until('!!document.querySelector(".site-usage").textContent', 'site estimate');
  const offered = await page.run(() => !!document.querySelector('#install-app'));
  if (!actual.before) {
    await page.run(() => { document.querySelector('#device-storage button').click(); });
    await page.until('document.querySelector("#device-storage button").hidden', 'permission decision');
  }
  const after = await page.run(async () => ({
    granted: await navigator.storage.persisted(), text: document.querySelector('#device-storage').innerText,
  }));
  t.diagnostic(JSON.stringify({ ...actual, offered, ...after }));
  assert.match(after.text, after.granted ? /включено/ : /не разрешил/);
  await page.stopServer();
  await page.restart();
  await page.open();
  assert.equal(await page.run(() => localStorage.getItem('nyrok.workouts.v1')), raw);
  assert.equal(await page.run(() => document.querySelectorAll('.diary-entry').length), 2);
});

test('PWA settings: simulated persistence grants, refusal, unavailable APIs and exceptions', isolated, async t => {
  const page = await setup(t);
  for (const mode of ['grant', 'deny', 'already', 'missing', 'read-error', 'request-error', 'no-request', 'no-estimate']) {
    const result = await page.run(async scenario => {
      let calls = 0;
      const manager = {
        async persisted() {
          if (scenario === 'read-error') throw Error();
          return scenario === 'already';
        },
        async estimate() {
          if (scenario === 'no-estimate') throw Error();
          return { usage: 5.5 * 1048576 };
        },
        async persist() {
          calls++;
          if (scenario === 'request-error') throw Error();
          return scenario === 'grant';
        },
      };
      if (scenario === 'no-request') delete manager.persist;
      Object.defineProperty(navigator, 'storage', { configurable: true, value: scenario === 'missing' ? undefined : manager });
      document.querySelector('[data-action="settings"]').click();
      await new Promise(resolve => setTimeout(resolve, 10));
      const button = document.querySelector('#device-storage button');
      const initial = calls, hidden = button.hidden;
      if (!hidden) { button.click(); button.click(); }
      await Promise.resolve();
      const text = document.querySelector('#device-storage').innerText;
      document.querySelector('dialog [data-action="close-modal"]').click();
      return { initial, hidden, calls, text };
    }, mode);
    assert.equal(result.initial, 0);
    assert.equal(result.hidden, ['already', 'missing', 'read-error', 'no-request'].includes(mode));
    assert.equal(result.calls, result.hidden ? 0 : 1);
    const expected = { grant: /включено/, deny: /не разрешил/, already: /включено/, missing: /не сообщает/,
      'read-error': /Не удалось проверить/, 'request-error': /Не удалось запросить/, 'no-request': /выключено/, 'no-estimate': /не разрешил/ };
    assert.match(result.text, expected[mode]);
    assert.equal(result.text.includes('Весь сайт, включая кеш, занимает около 5,5 МиБ'), !['missing', 'no-estimate'].includes(mode));
  }
  assert.equal(await page.run(() => localStorage.getItem('nyrok.workouts.v1')), raw);
});

for (const mode of ['accepted', 'dismissed', 'installed', 'standalone', 'ios']) {
  test('PWA settings: simulated installation ' + mode, isolated, async t => {
    const page = await setup(t, mode === 'ios');
    const result = await page.run(async scenario => {
      const find = selector => document.querySelector(selector);
      const open = () => find('[data-action="settings"]').click();
      let calls = 0;
      const invite = () => {
        const event = new Event('beforeinstallprompt', { cancelable: true });
        event.prompt = async () => { calls++; return { outcome: scenario }; };
        window.dispatchEvent(event);
      };
      if (scenario === 'standalone') Object.defineProperty(navigator, 'standalone', { value: true });
      if (scenario === 'ios') Object.defineProperty(navigator, 'userAgent', { value: 'iPhone Safari' });
      open();
      if (scenario === 'ios') {
        if (!window.promptSuppressed) throw Error('Missing pre-load test hook');
        if (find('#install-app')) throw Error('Unexpected native prompt');
        return find('#install-options').textContent;
      }
      invite();
      const before = calls;
      if (scenario === 'installed') window.dispatchEvent(new Event('appinstalled'));
      else if (scenario !== 'standalone') find('#install-app').click();
      await Promise.resolve();
      find('dialog [data-action="close-modal"]').click();
      invite();
      open();
      return { before, calls, hidden: !find('#install-options').childElementCount };
    }, mode);
    if (mode === 'ios') assert.match(result, /Safari.*На экран Домой/);
    else assert.deepEqual(result, { before: 0, calls: ['accepted', 'dismissed'].includes(mode) ? 1 : 0, hidden: true });
    assert.equal(await page.run(() => localStorage.getItem('nyrok.workouts.v1')), raw);
  });
}
