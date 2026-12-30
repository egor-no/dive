import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { serve } from '../scripts/server.mjs';
import { sandbox } from './offline-browser.js';
import { parseBackup } from '../src/domain.js';

const browser = process.env.NYROK_TEST_BROWSER;
const isolated = { skip: !browser && 'Set NYROK_TEST_BROWSER for isolated PWA tests' };
const fixture = JSON.parse(await readFile(new URL('./stable-v4.json', import.meta.url), 'utf8'));
const original = JSON.stringify({ ...fixture, workouts: fixture.workouts.slice(1) });
fixture.workouts[0].blocks[0].exercises[0].repeats = 5000; // 2 × (5000 + 1)
const file = JSON.stringify(fixture);

async function preview(page, source, historical = true) {
  await page.run((text, mode) => {
    document.querySelector('[data-action="settings"]').click();
    const files = new DataTransfer();
    files.items.add(new File([text], 'archive.json', { type: 'application/json' }));
    const field = document.querySelector(mode ? '#history-file' : '#import-file');
    field.files = files.files;
    field.dispatchEvent(new Event('change'));
  }, source, historical);
  if (!historical) {
    await page.until('!!document.querySelector("#import-error")?.textContent', 'ordinary import rejected');
    assert.match(await page.run(() => document.querySelector('#import-error').textContent), /10 000/);
    return;
  }
  await page.until('!!document.querySelector("#history-proceed")', 'historical review');
  await page.run(() => { document.querySelector('#history-proceed').click(); });
  await page.until('!!document.querySelector("#confirm-import")', 'final consent');
}

async function confirm(page) {
  await page.run(() => { document.querySelector('#confirm-import').click(); });
  await page.until('!document.querySelector("dialog[open]") && document.querySelectorAll(".diary-entry").length === 2', 'restored');
}

// Read the actual stored view through an independent adapter on each call.
async function state() {
  const { createDiaryStore } = await import('/src/diary-migration.js');
  const store = createDiaryStore();
  const { workouts, revision } = await store.getAll();
  return { workouts, revision, snapshots: await store.listSnapshots() };
}

test('historical IndexedDB replacement: cancel, abort after insertion, restart and restore re-export', isolated, async t => {
  const page = await sandbox(t, browser, (req, res) => serve(req, res, false));
  await page.run(async text => {
    localStorage.setItem('nyrok.workouts.v1', text);
    const { migrateToIndexedDB } = await import('/src/diary-migration.js');
    await migrateToIndexedDB();
  }, original);
  await page.open({ controlled: false });
  const before = await page.run(state);
  assert.deepEqual(before.workouts, JSON.parse(original).workouts);
  await preview(page, file);
  await page.run(() => { document.querySelector('.modal-actions [data-action="settings"]').click(); });
  assert.deepEqual(await page.run(state), before);

  await preview(page, file);
  await page.run(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      const request = add.apply(this, args);
      if (this.name === 'workouts') {
        IDBObjectStore.prototype.add = add;
        request.addEventListener('success', () => { window.aborted = true; this.transaction.abort(); });
      }
      return request;
    };
    document.querySelector('#confirm-import').click();
  });
  await page.until('window.aborted && !!document.querySelector("#import-confirm-error")?.textContent', 'aborted write');
  assert.deepEqual(await page.run(state), before);
  await preview(page, file);
  await confirm(page);
  await page.restart();
  await page.open({ controlled: false });
  const saved = await page.run(state);
  assert.deepEqual(saved.workouts, fixture.workouts);
  assert.equal(saved.snapshots.length, 1);
  const emergency = await page.run(async () => {
    const { createDiaryStore } = await import('/src/diary-migration.js');
    const store = createDiaryStore();
    const { revision } = await store.getAll();
    const text = await (await store.getRecoveryBackup()).text();
    const [snapshot] = await store.listSnapshots();
    await store.restoreSnapshot(snapshot.id, revision);
    return text;
  });
  assert.throws(() => parseBackup(emergency), /10 000/);
  assert.deepEqual(JSON.parse(emergency).workouts, fixture.workouts);
  assert.deepEqual((await page.run(state)).workouts, before.workouts);
  await page.until('document.querySelectorAll(".diary-entry").length === 1', 'restored snapshot');
  await preview(page, emergency);
  await confirm(page);
  assert.deepEqual((await page.run(state)).workouts, fixture.workouts);
  assert.equal(await page.run(() => localStorage.getItem('nyrok.workouts.v1')), original);
});

test('historical file recovery into missing migrated database keeps the old source and active marker', isolated, async t => {
  const page = await sandbox(t, browser, (req, res) => serve(req, res, false));
  const marker = 'active:' + crypto.randomUUID();
  await page.run((source, id) => {
    localStorage.setItem('nyrok.workouts.v1', source);
    localStorage.setItem('nyrok.workouts.v1.indexeddb', id);
  }, original, marker);
  await page.open({ controlled: false });
  await preview(page, file, false);
  await preview(page, file);
  assert.deepEqual(await page.run(() => indexedDB.databases()), []);
  await confirm(page);
  await page.restart();
  await page.open({ controlled: false });
  assert.deepEqual((await page.run(state)).workouts, fixture.workouts);
  assert.deepEqual(await page.run(() => Object.entries(localStorage).sort()), [
    ['nyrok.workouts.v1', original], ['nyrok.workouts.v1.indexeddb', marker],
  ]);
});
