import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFile, copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { temporaryProfile } from './browser-sandbox.js';
import { sandbox } from './offline-browser.js';

const browser = process.env.NYROK_TEST_BROWSER;
const isolated = { skip: !browser && 'Set NYROK_TEST_BROWSER to use a disposable browser' };
const raw = await readFile(new URL('./stable-v4.json', import.meta.url), 'utf8');
const builds = {};

// Build twice using the real production pipeline. Never patch dist or the
// working sources, even when running concurrently with the offline tests.
test.before(async () => {
  if (!browser) return;
  for (const label of ['A', 'B']) {
    const dir = await temporaryProfile();
    builds[label] = dir;
    const path = file => join(dir.path, file);
    await mkdir(path('src'));
    await mkdir(path('scripts'));
    const files = (await readdir(new URL('../src/', import.meta.url))).filter(name => /\.(js|css|svg|png|webp)$/.test(name));
    for (const file of ['scripts/build.mjs', 'scripts/server.mjs', 'scripts/sw.js', 'manifest.webmanifest',
      'favicon.svg', ...files.map(name => 'src/' + name)]) {
      await copyFile(new URL('../' + file, import.meta.url), path(file));
    }
    const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
    await writeFile(path('index.html'), html.replace('<body>', '<body data-build="' + label + '">'));
    await appendFile(path('src/app.js'), '\ndocument.body.dataset.script = "' + label + '";\n');
    await appendFile(path('src/styles.css'), '\nbody{--test-build:' + label + '}\n');
    execFileSync(process.execPath, [path('scripts/build.mjs')]);
    dir.serve = (await import(pathToFileURL(path('scripts/server.mjs')))).serve;
    const [version, integrity] = (await readFile(path('dist/sw.js'), 'utf8')).split('\n');
    dir.version = version;
    dir.assets = JSON.parse(integrity.slice('const INTEGRITY = '.length, -1));
  }
  assert.notEqual(builds.A.version, builds.B.version);
});
test.after(async () => {
  for (const dir of Object.values(builds)) await dir.dispose();
});

async function setup(t, { importFirst = false } = {}) {
  let release = 'A', fault = '', hit = false;
  let finishImport;
  const imported = new Promise(resolve => { finishImport = resolve; });
  const methods = new Set();
  const page = await sandbox(t, browser, (req, res, prod) => {
    methods.add(req.method);
    if (importFirst && req.url === '/src/rhythm-today.webp' && req.headers['sec-fetch-dest'] === 'empty') {
      return imported.then(() => builds[release].serve(req, res, prod));
    }
    if (fault && req.url === '/src/styles.css' && req.headers['sec-fetch-dest'] === 'empty') {
      hit = true;
      if (fault === 'interrupt') return res.destroy();
      return res.writeHead(200, { 'Content-Type': 'text/css' }).end('body {color:red}');
    }
    return builds[release].serve(req, res, prod);
  });
  if (!importFirst) await page.run(text => localStorage.setItem('nyrok.workouts.v1', text), raw);
  await page.open({ controlled: false });
  if (importFirst) {
    await page.run(text => {
      document.querySelector('[data-action="settings"]').click();
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], 'synthetic.json', { type: 'application/json' }));
      const file = document.querySelector('#import-file');
      file.files = transfer.files;
      file.dispatchEvent(new Event('change'));
    }, raw);
    await page.until('!!document.querySelector("#confirm-import")', 'preview v4');
    await page.run(() => { document.querySelector('#confirm-import').click(); });
    await page.until('!document.querySelector("#confirm-import") && document.querySelectorAll(".workout-title-button").length === 2', 'import v4');
    assert.equal(await page.run(async () => !!(await navigator.serviceWorker.getRegistration())?.active), false);
    finishImport();
  }
  await page.until('(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated")()', 'install A');
  await checkVersion(page, 'A');
  assert.equal(await page.run(() => !!document.querySelector('#apply-update')), false);
  await page.newTab();
  await page.open();
  await checkVersion(page, 'A');
  return Object.assign(page, {
    methods,
    publish(error) { release = 'B'; fault = error; },
    interruptedUpdate: () => hit,
  });
}

async function checkVersion(page, label) {
  await page.until('document.body?.dataset.script === "' + label + '"', 'release ' + label);
  const versions = await page.run(() => [document.body.dataset.build, document.body.dataset.script,
    getComputedStyle(document.body).getPropertyValue('--test-build').trim()]);
  assert.deepEqual(versions, [label, label, label]);
}

async function exportDiary() {
  document.querySelector('[data-action="settings"]').click();
  const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  let blob;
  try {
    URL.createObjectURL = file => { blob = file; return 'blob:test'; };
    HTMLAnchorElement.prototype.click = () => {};
    document.querySelector('[data-action="export"]').click();
    for (let i = 0; i < 100 && !blob; i++) await new Promise(resolve => setTimeout(resolve, 25));
    return JSON.parse(await blob.text());
  } finally {
    URL.createObjectURL = create;
    HTMLAnchorElement.prototype.click = click;
    document.querySelector('dialog [data-action="close-modal"]').click();
  }
}

async function onReturn(page) {
  await page.run(() => {
    // Simulate a return after the throttle interval without sleeping five minutes.
    const now = performance.now.bind(performance);
    performance.now = () => now() + 360000;
    document.dispatchEvent(new Event('visibilitychange'));
  });
}
const prompt = '!!document.querySelector("#apply-update")';
const apply = page => page.run(() => { document.querySelector('#apply-update').click(); });

async function cachedAssets() {
  const names = await caches.keys();
  if (names.length !== 1) throw Error('Unexpected cache count');
  const cache = await caches.open(names[0]);
  const hashes = {};
  for (const request of await cache.keys()) {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.href !== origin + url.pathname) throw Error('Unexpected cache key');
    const response = await cache.match(request);
    const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
    hashes[url.pathname] = 'sha256-' + btoa(String.fromCharCode(...new Uint8Array(digest)));
  }
  return hashes;
}

async function userStorage() {
  const image = { local: Object.entries(localStorage).sort(), databases: {} };
  for (const { name, version } of await indexedDB.databases()) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, version);
      request.onupgradeneeded = () => request.transaction.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const read = req => new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const stores = [...db.objectStoreNames];
      const tx = db.transaction(stores, 'readonly');
      const records = await Promise.all(stores.map(async key => {
        const store = tx.objectStore(key);
        return [key, await Promise.all([read(store.getAllKeys()), read(store.getAll())])];
      }));
      image.databases[name] = { version, records };
    } finally { db.close(); }
  }
  return image;
}

test('PWA lifecycle: import, offline edits, restart, update, offline export and privacy', isolated, async t => {
  const page = await setup(t, { importFirst: true });
  const expected = JSON.parse(raw);
  const checkExport = async () => {
    const actual = await page.run(exportDiary);
    assert.deepEqual(actual, { ...expected, exportedAt: actual.exportedAt });
  };
  await checkExport();
  await page.offline(true);
  await page.stopServer();
  await page.run(() => {
    document.querySelector('.workout-title-button[data-id="z"]').click();
    document.querySelector('[data-action="edit"]').click();
    const title = document.querySelector('[name="title"]');
    title.value = 'Offline 6.7';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#workout-form [type="submit"]').click();
  });
  await page.until('document.querySelector(".workout-title-button[data-id=z]")?.textContent === "Offline 6.7"', 'edit offline');
  expected.workouts[0].title = 'Offline 6.7';
  await page.run(() => { document.querySelector('.exercise-disclosure[data-id="z"]').open = true; });
  await page.until('!!document.querySelector("[data-action=quick-results][data-exercise-id=a]")', 'open results');
  await page.run(() => {
    document.querySelector('[data-action="quick-results"][data-exercise-id="a"]').click();
    const time = document.querySelector('[name="result-time"]');
    time.value = '57.12';
    time.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#quick-results-form [type="submit"]').click();
  });
  await page.until('!document.querySelector("dialog[open]")', 'save result');
  expected.workouts[0].blocks[0].exercises[1].results[0].timeCs = 5712;
  await checkExport();
  await page.restart();
  await page.open();
  await checkVersion(page, 'A');
  await checkExport();
  assert.deepEqual(await page.run(cachedAssets), builds.A.assets);
  const before = await page.run(userStorage);
  assert.ok(before.local.length && Object.keys(before.databases).length);

  await page.offline(true);
  page.publish();
  await page.startServer();
  await page.offline(false);
  await onReturn(page);
  await page.until(prompt, 'update after reconnect');
  await checkVersion(page, 'A');
  await apply(page);
  await checkVersion(page, 'B');
  await page.until('(async () => (await caches.keys()).length === 1)()', 'only release B');
  assert.deepEqual(await page.run(userStorage), before);
  await page.stopServer();
  await page.restart();
  await page.open();
  await checkVersion(page, 'B');
  await checkExport();
  assert.deepEqual(await page.run(cachedAssets), builds.B.assets);

  const base = await page.run(() => location.origin);
  const allowed = new Set(['/sw.js', ...Object.keys(builds.B.assets)]);
  assert.deepEqual([...page.methods], ['GET']);
  for (const path of page.requests) assert.ok(allowed.has(path), path);
  assert.ok(page.traffic.length > 0);
  for (const { url, method, hasPostData } of page.traffic) {
    const request = new URL(url);
    assert.equal(request.origin, base);
    assert.ok(allowed.has(request.pathname) && !request.search && method === 'GET' && !hasPostData, url);
  }
});

test('PWA update: first install, return, defer, startup, confirm once, unchanged v4 and offline restart', isolated, async t => {
  const page = await setup(t);
  const before = await page.run(exportDiary);
  assert.deepEqual(before.workouts, JSON.parse(raw).workouts);
  await delay(200);
  page.requests.length = 0;
  await page.run(() => {
    for (let i = 0; i < 10; i++) document.dispatchEvent(new Event('visibilitychange'));
  });
  await delay(200);
  assert.deepEqual(page.requests, []);
  page.publish();
  await onReturn(page);
  await page.until(prompt, 'offer B');
  await checkVersion(page, 'A');
  assert.equal((await page.run(() => caches.keys())).length, 2);
  await page.run(() => {
    document.querySelector('#defer-update').click();
    for (let i = 0; i < 5; i++) document.dispatchEvent(new Event('visibilitychange'));
  });
  await delay(300);
  assert.equal(await page.run(() => !!document.querySelector('.pwa-update')), false);
  // Keep A open while another window starts, so native activation cannot
  // occur just because the last client closed.
  const tabs = await page.secondTab();
  await page.open();
  await page.until(prompt, 'existing waiting version at startup');
  await checkVersion(page, 'A');
  await tabs.close();
  await onReturn(page);
  assert.equal(await page.run(() => !!document.querySelector('.pwa-update')), false);
  // A fresh start with a controlled client still open is a new opportunity.
  const next = await page.secondTab();
  await page.open();
  await page.until(prompt, 'next offer');
  await next.first();
  await page.run(() => { location.reload(); });
  await page.until(prompt, 'offer on reload');
  await next.close();
  await apply(page);
  await checkVersion(page, 'B');
  const started = await page.run(() => performance.timeOrigin);
  const after = await page.run(exportDiary);
  assert.deepEqual(after, { ...before, exportedAt: after.exportedAt });
  await delay(600);
  assert.equal(await page.run(() => performance.timeOrigin), started);
  assert.equal(await page.run(() => !!document.querySelector('.pwa-update')), false);
  await page.until('(async () => (await caches.keys()).length === 1)()', 'old cache released');
  await page.stopServer();
  await page.restart();
  await page.open();
  await checkVersion(page, 'B');
  assert.deepEqual((await page.run(exportDiary)).workouts, before.workouts);
});

test('PWA update: lost waiting resource prevents a confirmed switch and keeps the running cache', isolated, async t => {
  const page = await setup(t);
  const [old] = await page.run(() => caches.keys());
  page.publish();
  await onReturn(page);
  await page.until(prompt, 'offer B');
  assert.ok(await page.run(async previous => {
    const next = (await caches.keys()).find(name => name !== previous);
    return (await caches.open(next)).delete('/src/editor.js');
  }, old));
  await refused(page, 'Не удалось');
  assert.ok(await page.run(key => caches.has(key), old));
});

for (const fault of ['interrupt', 'corrupt']) {
  test('PWA update: retain A after ' + fault + ' during installation of B', isolated, async t => {
    const page = await setup(t);
    const cachesBefore = await page.run(() => caches.keys());
    page.publish(fault);
    await onReturn(page);
    for (let i = 0; i < 100 && !page.interruptedUpdate(); i++) await delay(50);
    assert.ok(page.interruptedUpdate());
    await page.until('(async () => {const r = await navigator.serviceWorker.getRegistration(); return !r.installing && !r.waiting;})()', 'failed install');
    assert.deepEqual(await page.run(() => caches.keys()), cachesBefore);
    assert.equal(await page.run(() => !!document.querySelector('.pwa-update')), false);
    await page.stopServer();
    await page.newTab();
    await page.open();
    await checkVersion(page, 'A');
    assert.deepEqual((await page.run(exportDiary)).workouts, JSON.parse(raw).workouts);
  });
}

async function refused(page, reason) {
  await apply(page);
  await page.until('document.querySelector(".pwa-update p")?.textContent.includes(' + JSON.stringify(reason) + ')', reason);
  assert.equal(await page.run(async () => (await navigator.serviceWorker.getRegistration()).waiting?.state), 'installed');
  await checkVersion(page, 'A');
}

test('PWA update: another tab with a draft is never reloaded or switched', isolated, async t => {
  const page = await setup(t);
  await page.run(() => {
    document.querySelector('[data-action="add"]').click();
    document.querySelector('#create-empty').click();
    const field = document.querySelector('[name="title"]');
    field.value = 'Unfinished swim';
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const start = await page.run(() => performance.timeOrigin);
  const peer = await page.secondTab();
  page.publish();
  await page.open();
  await page.until(prompt, 'startup update');
  // Backgrounding the first tab flushes its draft. The new tab may
  // therefore need to dismiss the independent resume dialog first.
  await checkVersion(page, 'A');
  await page.run(() => {
    if (document.querySelector('[data-resume]')) document.querySelector('dialog [data-action="close-modal"]').click();
  });
  await refused(page, 'остальные вкладки');
  await peer.first();
  assert.equal(await page.run(() => performance.timeOrigin), start);
  assert.equal(await page.run(() => document.querySelector('[name="title"]').value), 'Unfinished swim');
  await checkVersion(page, 'A');
  await page.run(() => {
    document.querySelector('dialog [data-action="close-modal"]').click();
    document.querySelector('#keep-draft').click();
  });
  await page.until('!document.querySelector("dialog[open]")', 'saved draft');
  await peer.close();
  await page.until(prompt, 'first tab waiting');
  await apply(page);
  await checkVersion(page, 'B');
  await page.until('!!document.querySelector("[data-resume]")', 'draft after update');
  await page.run(() => { document.querySelector('[data-resume]').click(); });
  assert.equal(await page.run(() => document.querySelector('[name="title"]').value), 'Unfinished swim');
});

test('PWA update: editor, failed autosave, quick results, in-flight write and import preview block activation', isolated, async t => {
  const page = await setup(t);
  page.publish();
  await onReturn(page);
  await page.until(prompt, 'available');
  await page.run(() => {
    document.querySelector('[data-action="add"]').click();
    document.querySelector('#create-empty').click();
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'drafts') throw new DOMException('Full', 'QuotaExceededError');
      return put.apply(this, args);
    };
    window.restoreWrites = () => { IDBObjectStore.prototype.put = put; };
    const field = document.querySelector('[name="title"]');
    field.value = 'Still editing';
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await refused(page, 'редактор');
  await page.run(() => {
    document.querySelector('dialog [data-action="close-modal"]').click();
    document.querySelector('#keep-draft').click();
  });
  await page.until('document.querySelector("#draft-error")?.hidden === false', 'draft failed');
  await refused(page, 'редактор');
  assert.equal(await page.run(() => document.querySelector('[name="title"]').value), 'Still editing');
  await page.run(() => {
    window.restoreWrites();
    document.querySelector('#discard-editing').click();
    document.querySelector('.exercise-disclosure').open = true;
  });
  await page.until('!!document.querySelector("[data-action=quick-results]")', 'quick results');
  await page.run(() => {
    document.querySelector('[data-action="quick-results"]').click();
    const field = document.querySelector('[name="result-time"]');
    field.value = '37.12';
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await refused(page, 'редактор');
  assert.equal(await page.run(() => document.querySelector('[name="result-time"]').value), '37.12');
  await page.run(() => new Promise(resolve => {
    navigator.locks.request('nyrok.workouts.v1', () => new Promise(release => {
      window.finishWrite = release;
      resolve(true);
    }));
  }));
  await page.run(() => { document.querySelector('#quick-results-form [type="submit"]').click(); });
  await refused(page, 'записи');
  await page.run(() => { window.finishWrite(); });
  await page.until('!document.querySelector("dialog[open]")', 'write committed');
  const saved = await page.run(exportDiary);
  assert.ok(saved.workouts[0].blocks[0].exercises[0].results.some(r => r.timeCs === 3712));
  await page.run(text => {
    document.querySelector('[data-action="settings"]').click();
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], 'fixture.json'));
    const file = document.querySelector('#import-file');
    file.files = transfer.files;
    file.dispatchEvent(new Event('change'));
  }, raw);
  await page.until('!!document.querySelector("#confirm-import")', 'import preview');
  await refused(page, 'открытом окне');
  await page.run(() => { document.querySelector('dialog [data-action="close-modal"]').click(); });
  await apply(page);
  await checkVersion(page, 'B');
  assert.deepEqual((await page.run(exportDiary)).workouts, saved.workouts);
});
