import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { sandbox } from './offline-browser.js';

const browser = process.env.NYROK_TEST_BROWSER;
const isolated = { skip: !browser && 'Set NYROK_TEST_BROWSER to use a disposable browser' };
const source = await readFile(new URL('./stable-v4.json', import.meta.url), 'utf8');

test.before(() => {
  if (browser) execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build.mjs', import.meta.url))]);
});

async function install(page) {
  await page.open({ controlled: false });
  await page.until('(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated")()', 'installation');
  page.requests.length = 0;
  await page.newTab();
  await page.open();
  assert.deepEqual(page.requests.filter(path => path !== '/sw.js'), []);
}

test('Offline help and privacy after a restart on desktop and mobile', isolated, async t => {
  const page = await sandbox(t, browser);
  await page.run(text => localStorage.setItem('nyrok.workouts.v1', text), source);
  await install(page);
  await page.stopServer();
  await page.restart();
  await page.open();
  assert.ok(await page.run(async () => !!(await caches.match('/src/guide.js'))));
  for (const width of [1280, 390, 320]) {
    await page.viewport(width, 800, width < 600);
    const result = await page.run(async () => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const find = selector => document.querySelector(selector);
      const click = selector => find(selector).click();
      const fits = () => find('dialog').scrollWidth <= find('dialog').clientWidth + 1;
      click(innerWidth < 600 ? '.mobile-nav [data-action=settings]' : '.sidebar [data-action=settings]');
      const links = [...document.querySelectorAll('.guide-links button')].every(b => b.offsetWidth > 0);
      click('#open-help');
      const topics = [...document.querySelectorAll('#user-help details')];
      for (const topic of topics) if (!topic.open) topic.querySelector('summary').click();
      const help = find('#modal-title').textContent === 'Помощь' && topics.length === 9 &&
        topics.every(topic => topic.querySelector('p').offsetHeight > 0) && fits();
      click('.guide-back');
      click('#open-privacy');
      const policy = find('#modal-title').textContent === 'Политика конфиденциальности' &&
        find('#privacy-policy').innerText.includes('Файлы JSON не зашифрованы') && fits();
      click('dialog .modal-actions [data-action=settings]');
      const returned = !!find('#open-help');
      click('dialog [data-action=close-modal]');
      return { width: innerWidth, links, help, policy, returned, closed: !find('dialog[open]') };
    });
    assert.deepEqual(result, { width, links:true, help:true, policy:true, returned:true, closed:true });
  }
  assert.equal(await page.run(() => localStorage.getItem('nyrok.workouts.v1')), source);
});

test('Cold start, interrupted installation and a lost static module', isolated, async t => {
  const page = await sandbox(t, browser);
  await page.run(text => localStorage.setItem('nyrok.workouts.v1', text), source);
  await page.offline(true);
  await page.open({ cold: true });
  await page.newTab();
  page.interrupt(true);
  await page.open({ controlled: false });
  await page.until('performance.getEntriesByType("resource").some(r => r.name.endsWith("/src/register-sw.js"))', 'registration script');
  for (let i = 0; i < 100 && !page.interrupted; i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(page.interrupted);
  await page.until('(async () => !(await navigator.serviceWorker.getRegistration()) && !(await caches.keys()).length)()', 'failed installation');
  assert.deepEqual((await page.run(ui, 'export')).workouts, JSON.parse(source).workouts);
  page.interrupt(false);
  await page.newTab();
  await install(page);
  await page.run(async () => {
    const [name] = await caches.keys();
    if (!await (await caches.open(name)).delete('/src/editor.js')) throw Error('Missing test asset');
  });
  await page.stopServer();
  await page.newTab();
  await page.open({ ready: '#offline-error' });
  assert.equal(await page.run(() => localStorage.getItem('nyrok.workouts.v1')), source);
  await page.startServer();
  await page.newTab();
  await page.open();
  await page.until('(async () => !!(await caches.match("/src/editor.js")))()', 'repaired cached module');
  await page.stopServer();
  await page.newTab();
  await page.open();
  assert.deepEqual((await page.run(ui, 'export')).workouts, JSON.parse(source).workouts);
  await page.run(async () => {
    const [name] = await caches.keys();
    if (!await (await caches.open(name)).delete('/')) throw Error('Missing cached HTML');
  });
  await page.newTab();
  await page.open({ ready: 'body', hash: '', controlled: false });
  assert.match(await page.run(() => document.body.innerText), /Подключитесь к сети/);
  await page.startServer();
  await page.newTab();
  await page.open();
  assert.deepEqual((await page.run(ui, 'export')).workouts, JSON.parse(source).workouts);
});

async function cacheFiles() {
  const names = await caches.keys();
  return (await Promise.all(names.map(async name => {
    const entries = await (await caches.open(name)).keys();
    return entries.map(r => r.url);
  }))).flat().sort();
}

test('Offline diary, PNGs, snapshots, tab reopen and process restart with the server stopped', isolated, async t => {
  const page = await sandbox(t, browser);
  await install(page);
  const initialAssets = await page.run(cacheFiles);
  assert.ok(initialAssets.includes(new URL('/src/app.js', initialAssets[0]).href));
  await page.offline(true);
  await page.run(ui, 'draft');
  await page.newTab();
  await page.offline(true);
  await page.open();
  const saved = await page.run(ui, 'save');
  assert.equal(saved.version, 4);
  assert.equal(saved.workouts.length, 1);
  const [workout] = saved.workouts;
  assert.equal(workout.title, 'Offline edited');
  assert.equal(workout.blocks[0].favorite, true);
  assert.equal(workout.blocks[0].exercises[0].results[0].timeCs, 3871);
  assert.deepEqual(page.requests.filter(path => path !== '/sw.js'), []);
  await page.stopServer();
  await page.newTab();
  await page.open();
  assert.deepEqual((await page.run(ui, 'trash')).workouts, saved.workouts);
  const combined = JSON.stringify({ ...saved, workouts: [...saved.workouts, ...JSON.parse(source).workouts] });
  assert.deepEqual((await page.run(ui, 'import', combined)).workouts, JSON.parse(combined).workouts);
  assert.deepEqual((await page.run(ui, 'snapshot')).workouts, saved.workouts);
  for (const kind of ['workout', 'month', 'year']) {
    const designs = await page.run(ui, kind, workout.date);
    assert.equal(new Set(designs).size, 3, kind);
  }
  await page.restart();
  await page.open({ hash: '', ready: '[data-action="settings"]' });
  assert.deepEqual((await page.run(ui, 'export')).workouts, saved.workouts);
  assert.deepEqual(await page.run(cacheFiles), initialAssets);
  await page.startServer();
  await page.offline(true);
  await page.offline(false);
  await page.newTab();
  await page.open();
  assert.deepEqual((await page.run(ui, 'export')).workouts, saved.workouts);
  assert.deepEqual(page.requests.filter(path => path !== '/sw.js'), []);
});

for (const fromFile of [false, true]) {
test('Offline emergency download and durable recovery from ' + (fromFile ? 'file' : 'localStorage'), isolated, async t => {
  const page = await sandbox(t, browser);
  const old = fromFile ? JSON.stringify({ ...JSON.parse(source), workouts: JSON.parse(source).workouts.slice(0, 1) }) : source;
  await page.run((text, id) => {
    localStorage.setItem('nyrok.workouts.v1', text);
    localStorage.setItem('nyrok.workouts.v1.indexeddb', 'active:' + id);
  }, old, crypto.randomUUID());
  await install(page);
  await page.stopServer();
  await page.newTab();
  await page.open();
  assert.equal(await page.run(ui, 'emergency'), old);
  const result = await page.run(ui, fromFile ? 'restore-file' : 'restore', source);
  assert.deepEqual(result.workouts, JSON.parse(source).workouts);
  await page.restart();
  await page.open();
  assert.deepEqual((await page.run(ui, 'export')).workouts, JSON.parse(source).workouts);
  assert.equal(await page.run(() => localStorage.getItem('nyrok.workouts.v1')), old);
});
}

// Executed only via sandbox.run in an authenticated top-level page. Intercept
// finished download blobs instead of writing to the user's Downloads directory.
async function ui(step, input) {
  const find = selector => document.querySelector(selector);
  const check = (condition, label) => { if (!condition) throw Error(step + ': ' + label); };
  const until = async (fn, label) => {
    for (let i = 0; i < 240; i++) {
      if (await fn()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw Error(step + ': timed out ' + label + ' ' + (find('dialog')?.innerText || document.body.innerText).slice(-260));
  };
  const wait = selector => until(() => find(selector), selector);
  const click = selector => {
    const button = find('dialog[open] ' + selector) || find(selector);
    check(button && !button.disabled, selector);
    button.click();
  };
  const edit = (selector, value) => {
    const field = find(selector);
    check(field, selector);
    field.value = value;
    for (const event of ['input', 'change']) field.dispatchEvent(new Event(event, { bubbles: true }));
  };
  const type = (name, value) => edit('[name="' + name + '"]', value);
  const close = () => click('[data-action="close-modal"]');
  const settings = () => click('[data-action="settings"]');
  const route = async (hash, selector) => {
    location.hash = hash;
    await wait(selector);
  };
  async function download(selector) {
    const original = HTMLAnchorElement.prototype.click;
    const create = URL.createObjectURL;
    const blobs = new Map();
    let file;
    try {
      URL.createObjectURL = blob => {
        const url = create.call(URL, blob);
        blobs.set(url, blob);
        return url;
      };
      HTMLAnchorElement.prototype.click = function () { file = blobs.get(this.href); };
      await wait(selector + ':enabled');
      click(selector);
      await until(() => file, selector);
      return file;
    } finally {
      HTMLAnchorElement.prototype.click = original;
      URL.createObjectURL = create;
    }
  }
  const exportDiary = async () => {
    settings();
    const file = await download('[data-action="export"]');
    close();
    return JSON.parse(await file.text());
  };
  if (step === 'export') return exportDiary();
  if (step === 'emergency') {
    settings();
    check(find('.error-banner') && !find('[data-action="export"]'), 'ordinary export should be locked');
    const file = await download('[data-action="export-before-migration"]');
    close();
    return file.text();
  }
  if (step === 'draft') {
    const { latestSummaryMonth } = await import('/src/monthly-summary.js');
    const { createDraftStore } = await import('/src/workout-drafts.js');
    const drafts = createDraftStore();
    click('[data-action="add"]'); click('#create-empty');
    type('title', 'Offline');
    type('date', latestSummaryMonth() + '-01');
    click('#add-block');
    type('exercise-distance', '50');
    type('exercise-style', 'freestyle');
    type('exercise-repeats', '2');
    click('[data-edit="block-favorite"]');
    type('favorite-name', 'Offline block');
    click('.favorite-name-form [type="submit"]');
    await until(async () => (await drafts.list()).length === 1, 'autosave');
    return;
  }
  if (step === 'save') {
    await wait('[data-resume]');
    click('[data-resume]');
    await wait('#workout-form');
    check(find('[name="title"]').value === 'Offline', 'draft');
    click('#workout-form [type="submit"]');
    await wait('.workout-title-button');
    click('.workout-title-button'); click('[data-action="edit"]');
    type('title', 'Offline edited');
    type('comment', 'ocean');
    click('#workout-form [type="submit"]');
    await until(() => find('.workout-title-button').textContent === 'Offline edited', 'edit');
    find('.exercise-disclosure').open = true;
    await wait('[data-action="quick-results"]');
    click('[data-action="quick-results"]');
    type('result-time', '38.71');
    click('#quick-results-form [type="submit"]');
    await wait('.record-marker');
    click('[data-action="library"]');
    check(find('.favorite-library-row')?.textContent.includes('Offline block'), 'favorite');
    click('[data-favorite-close]');
    return exportDiary();
  }
  if (step === 'trash') {
    click('.workout-title-button'); click('[data-action="delete"]'); click('#confirm-delete');
    await until(() => !find('.workout-title-button'), 'delete');
    settings(); click('[data-action="trash"]');
    await wait('[data-restore]'); click('[data-restore]');
    await until(() => !find('[data-restore]') && find('.record-marker'), 'trash restore');
    close();
    return exportDiary();
  }
  if (['import', 'snapshot', 'restore', 'restore-file'].includes(step)) {
    settings();
    if (step === 'import' || step === 'restore-file') {
      const transfer = new DataTransfer();
      transfer.items.add(new File([input], 'synthetic.json', { type: 'application/json' }));
      const field = find('#import-file');
      field.files = transfer.files;
      field.dispatchEvent(new Event('change'));
    } else if (step === 'restore') click('#recover-local');
    else {
      click('[data-action="snapshots"]');
      await wait('[data-action="snapshot-preview"]'); click('[data-action="snapshot-preview"]');
    }
    await wait('#confirm-import'); click('#confirm-import');
    await until(() => !find('#confirm-import') && find('.workout-title-button'), step);
    if (step === 'import') {
      const rows = () => document.querySelectorAll('.diary-entry').length;
      check(rows() === 3, 'imported count');
      edit('#diary-search', 'ocean');
      await until(() => rows() === 1, 'search');
      edit('#diary-search', '');
      await until(() => rows() === 3, 'reset search');
      edit('#diary-month', '2025-01');
      check(rows() === 2, 'month filter');
      edit('#diary-month', '');
    }
    return exportDiary();
  }
  const workout = step === 'workout';
  if (workout) {
    click('.workout-title-button'); click('[data-action="share-workout"]');
  } else {
    if (step === 'month') {
      await route('stats', '.bar-chart');
      await route('achievements', '[data-action="achievement-history"]');
      await route('month', '#share-month');
    } else await route('year/' + input.slice(0, 4), '#share-year');
    check(find('.month-summary-distance strong')?.textContent === '100', 'total meters');
    click('#share-' + step);
  }
  const kind = workout ? 'workout' : 'month';
  const button = '#download-' + kind;
  await wait(button + ':enabled');
  const hashes = [];
  for (const design of document.querySelectorAll('[data-' + kind + '-design]')) {
    await wait(button + ':enabled');
    design.click();
    const file = await download(button);
    const bitmap = await createImageBitmap(file);
    check(file.type === 'image/png' && bitmap.width === 1080 && bitmap.height === 1350, 'PNG');
    bitmap.close();
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    hashes.push(Array.from(new Uint8Array(digest)).join(','));
  }
  close();
  if (workout) close();
  return hashes;
}
