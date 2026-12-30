import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { sandbox } from './offline-browser.js';

const browser = process.env.NYROK_TEST_BROWSER;
const isolated = { skip: !browser && 'Set NYROK_TEST_BROWSER for isolated onboarding tests' };
const source = await readFile(new URL('./stable-v4.json', import.meta.url), 'utf8');
const home = { controlled: false, hash: '', ready: '#main' };
test.before(() => {
  if (browser) execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build.mjs', import.meta.url))]);
});

async function start(t, raw) {
  const page = await sandbox(t, browser);
  if (raw !== undefined) await page.run(text => localStorage.setItem('nyrok.workouts.v1', text), raw);
  await page.open(home);
  return page;
}
const visible = page => page.run(() => !!document.querySelector('.welcome'));
const diary = page => page.run(() => localStorage.getItem('nyrok.workouts.v1'));
const click = (page, selector) => page.run(s => { document.querySelector(s).click(); }, selector);

test('welcome on fresh storage, responsive and available offline, skip persists after restart', isolated, async t => {
  const page = await start(t);
  assert.equal(await visible(page), true);
  await page.until('(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated")()', 'worker');
  await page.stopServer();
  await page.newTab();
  await page.open({ ...home, controlled: true });
  for (const width of [1280, 390, 320]) {
    await page.viewport(width, 844, width < 600);
    assert.equal(await page.run(() => document.documentElement.scrollWidth <= innerWidth &&
      document.querySelectorAll('.welcome-actions button').length === 3 &&
      document.querySelector('.welcome-story img').naturalWidth > 0), true);
  }
  await click(page, '[data-action="skip-welcome"]');
  assert.equal(await visible(page), false);
  await page.restart();
  await page.open({ ...home, controlled: true });
  assert.equal(await visible(page), false);
  assert.equal(await diary(page), null);
});

for (const [label, raw] of [['existing', source], ['previously emptied', '{"version":4,"workouts":[]}'], ['unreadable', '{broken']]) {
  test('welcome stays hidden for ' + label + ' diary', isolated, async t => {
    const page = await start(t, raw);
    assert.equal(await visible(page), false);
    assert.equal(await page.run(() => !!document.querySelector('.error-banner')), label === 'unreadable');
    assert.equal(await diary(page), raw);
  });
}

for (const action of ['add', 'demo-on', 'choose-import']) {
  test('welcome action ' + action + ' leaves real diary untouched on return', isolated, async t => {
    const page = await start(t);
    await click(page, '.welcome [data-action="' + action + '"]');
    if (action === 'add') {
      await page.until('!!document.querySelector("#workout-form")', 'first workout');
      await click(page, 'dialog [data-action="close-modal"]');
    } else if (action === 'demo-on') {
      await page.until('!!document.querySelector(".demo-banner") && !!document.querySelector(".recent-list")', 'demo');
      await click(page, '.demo-banner [data-action="demo-off"]');
    } else {
      await page.run(text => {
        const input = document.querySelector('#import-file');
        const files = new DataTransfer();
        files.items.add(new File([text], 'synthetic.json', { type: 'application/json' }));
        input.files = files.files;
        input.dispatchEvent(new Event('change'));
      }, source);
      await page.until('!!document.querySelector("#confirm-import")', 'import preview');
      await click(page, 'dialog [data-action="settings"]');
      await click(page, 'dialog [data-action="close-modal"]');
    }
    assert.equal(await page.run(() => !!document.querySelector('dialog[open], .demo-banner, .welcome')), false);
    assert.equal(await diary(page), null);
    await page.newTab();
    await page.open(home);
    assert.equal(await visible(page), false);
    assert.equal(await diary(page), null);
  });
}
