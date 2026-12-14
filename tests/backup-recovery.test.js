import test from 'node:test';
import assert from 'node:assert/strict';
import { backupJSON, validateWorkout } from '../src/domain.js';
import { checkBackupSize, MAX_BACKUP_MIB, readWorkouts, STORAGE_KEY } from '../src/storage.js';

const damaged = '  {"version":4,"workouts":[{"title":"Заплыв"\n';
const workout = { id: 'swim', date: '2020-01-01', createdAt: '2020-01-01T10:00:00Z',
  title: '', status: 'COMPLETED', blocks: [], comment: '', distance: 500, durationCs: null, style: '' };
const valid = backupJSON([workout]);

// Exercise the actual settings, import and download handlers with an in-memory diary.
async function openSettings(t, initial) {
  const downloads = [], writes = [];
  const storage = {
    raw: initial,
    getItem(key) {
      assert.equal(key, STORAGE_KEY);
      if (this.raw instanceof Error) throw this.raw;
      return this.raw;
    },
    setItem(key, value) { assert.equal(key, STORAGE_KEY); writes.push(value); this.raw = value; },
  };
  const elements = new Map();
  function select(selector) {
    if (!elements.has(selector)) elements.set(selector, { ...node(), ownerDocument: document });
    const element = elements.get(selector);
    if (selector === '[data-backup-controls]') {
      const match = select('#modal-root').innerHTML.match(/data-backup-controls="(\w+)"/);
      if (!match) return null;
      element.dataset = { backupControls: match[1] };
    }
    return element;
  }
  function node() {
    return {
      listeners: {}, addEventListener(type, listener) { this.listeners[type] = listener; },
      classList: { add() {}, remove() {} }, append() {}, setAttribute() {}, replaceChildren() {},
      dataset: {}, children: [], validity: {}, value: '', isConnected: true, focus() {}, insertAdjacentHTML() {},
      showModal() {}, close() {}, querySelector: select, querySelectorAll: () => [],
      click() { downloads.push({ name: this.download, blob: this.href }); },
    };
  }
  const document = { ...node(), body: node(), createElement: node };
  const window = node();
  const navigator = { locks: { request: async (key, options, task) => task() } };
  for (const [key, value] of Object.entries({ document, window, navigator, location: { hash: '#diary' }, localStorage: storage })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; });
  }
  t.mock.method(globalThis, 'setInterval', () => 0);
  t.mock.method(globalThis, 'setTimeout', () => 0);
  t.mock.method(URL, 'createObjectURL', blob => blob);
  await import(`../src/app.js?backup=${encodeURIComponent(t.name)}`);
  const click = (action, id, exerciseId) => document.listeners.click({ target: { closest: () => ({ dataset: { action, id, exerciseId } }) } });
  click('settings');
  return {
    downloads, writes, storage, click, select, html: () => select('#modal-root').innerHTML,
    preview: (file = new Blob([valid])) => select('#import-file').listeners.change({ target: { files: [file] } }),
    confirm: () => select('#confirm-import').listeners.click(),
    changeStorage(raw) {
      storage.raw = raw;
      window.listeners.storage({ key: STORAGE_KEY });
      return select('[data-backup-controls]')?.innerHTML;
    },
  };
}

test('old formatted storage remains untouched until a save, which writes compact JSON', async t => {
  const formatted = JSON.stringify({ version: 4, exportedAt: '2020-01-01T10:00:00Z', workouts: [workout] }, null, 2);
  const ui = await openSettings(t, formatted);
  assert.deepEqual(readWorkouts(ui.storage), [workout]);
  assert.equal(ui.storage.raw, formatted);
  assert.deepEqual(ui.writes, []);
  await ui.preview();
  await ui.confirm();
  assert.equal(ui.writes.length, 1);
  assert.equal(ui.storage.raw, JSON.stringify(JSON.parse(ui.storage.raw)));
  assert.ok(ui.storage.raw.length < formatted.length);
  assert.equal(JSON.parse(ui.storage.raw).version, 4);
  assert.deepEqual(readWorkouts(ui.storage), [workout]);
});

test('readable UTF-8 export above 5 MiB can be restored without losing data', async t => {
  const entries = Array.from({ length: 1300 }, (_, i) => ({ ...workout, id: 'swim-' + i, comment: 'ю'.repeat(2000) }));
  entries[0] = validateWorkout({ ...workout, comment: 'Привет!\nВторая строка', blocks: [
    { id: 'block', title: 'Разминка', rounds: 2, exercises: [
      { id: 'exercise', distance: 50, repeats: 3, style: 'freestyle', technique: 'В ластах', description: '',
        resultMode: 'each', results: [{ id: 'result', timeCs: 3712, round: 2, repeat: 3 }] },
    ] },
  ] });
  const ui = await openSettings(t, backupJSON(entries, { compact: true }));
  ui.click('export');
  const file = ui.downloads[0].blob;
  const text = await file.text();
  assert.ok(file.size > 5 * 1024 * 1024 && text.length < 5 * 1024 * 1024);
  assert.equal(text, JSON.stringify(JSON.parse(text), null, 2));
  ui.changeStorage(valid);
  await ui.preview(file);
  assert.deepEqual(ui.writes, []);
  await ui.confirm();
  assert.equal(ui.writes.length, 1);
  assert.deepEqual(readWorkouts(ui.storage), entries);
});

test('the shared file limit is inclusive and oversized files are rejected before reading', async t => {
  const ui = await openSettings(t, valid);
  const limit = MAX_BACKUP_MIB * 1024 * 1024;
  assert.doesNotThrow(() => checkBackupSize(limit));
  let read = false;
  await ui.preview({ size: limit + 1, async text() { read = true; return valid; } });
  assert.equal(read, false);
  assert.match(ui.select('#import-error').textContent, /превышает .* МиБ/);
  assert.doesNotMatch(ui.html(), /id="confirm-import"/);
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
});

test('an oversized formatted backup is neither downloaded nor committed on import', async t => {
  const ui = await openSettings(t, valid);
  const entries = Array.from({ length: 2000 }, (_, i) => ({ ...workout, id: 'swim-' + i, comment: 'x'.repeat(2000) }));
  await ui.preview(new Blob([backupJSON(entries, { compact: true })]));
  // Simulate the formatted file exceeding the limit without allocating a 32 MiB fixture.
  t.mock.getter(Blob.prototype, 'size', () => MAX_BACKUP_MIB * 1024 * 1024 + 1);
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /после форматирования превышает/);
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
  ui.click('export');
  assert.match(ui.select('#import-error, #import-confirm-error').textContent, /после форматирования превышает/);
  assert.deepEqual(ui.downloads, []);
});

test('quota failure during import keeps the previous diary in memory and in storage', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview(new Blob([backupJSON([{ ...workout, title: 'Новый дневник' }])]));
  ui.storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /недостаточно места/);
  assert.match(ui.html(), /id="confirm-import"/);
  assert.equal(ui.storage.raw, valid);
  ui.click('export');
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, [workout]);
});

test('quota failure keeps the workout editor and its draft intact', async t => {
  const ui = await openSettings(t, valid);
  ui.click('edit', workout.id);
  ui.select('[name="date"]').value = workout.date;
  ui.select('[name="title"]').value = 'Новый заголовок';
  ui.storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  await ui.select('#workout-form').listeners.submit({ preventDefault() {} });
  assert.match(ui.select('#form-error').textContent, /недостаточно места/);
  assert.match(ui.html(), /workout-form/);
  assert.equal(ui.select('[name="title"]').value, 'Новый заголовок');
  assert.equal(ui.storage.raw, valid);
});

test('damaged diary only offers the exact original and is replaced only after confirmation', async t => {
  const ui = await openSettings(t, damaged);
  const settings = ui.html();
  await ui.preview();
  for (const html of [settings, ui.html()]) {
    assert.match(html, /Не удалось прочитать существующий дневник/);
    assert.doesNotMatch(html, /data-action="export"|Скачать текущий дневник/);
    assert.match(html, /data-action="export-raw"/);
  }
  ui.click('export');
  assert.equal(ui.downloads.length, 0);
  ui.click('export-raw');
  assert.match(ui.downloads[0].name, /^nyrok-recovery-/);
  assert.equal(await ui.downloads[0].blob.text(), damaged);
  assert.deepEqual(ui.writes, []);
  assert.equal(ui.storage.raw, damaged);
  await ui.confirm();
  assert.equal(ui.writes.length, 1);
  assert.deepEqual(JSON.parse(ui.storage.raw).workouts, JSON.parse(valid).workouts);
  ui.click('settings');
  assert.match(ui.html(), /data-action="export"/);
});

test('unreadable or missing source never produces a substitute download', async t => {
  const ui = await openSettings(t, new Error('Storage access denied'));
  assert.match(ui.html(), /недоступны для скачивания/);
  assert.doesNotMatch(ui.html(), /data-action="export/);
  ui.click('export');
  ui.click('export-raw');
  ui.storage.raw = null;
  ui.click('export-raw');
  assert.deepEqual(ui.downloads, []);
  assert.deepEqual(ui.writes, []);
});

test('normal export works and an open import preview loses its export action on a read error', async t => {
  const ui = await openSettings(t, valid);
  ui.click('export');
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, JSON.parse(valid).workouts);
  await ui.preview();
  assert.match(ui.html(), /Скачать текущий дневник/);
  const updated = ui.changeStorage(damaged);
  assert.match(updated, /При подтверждении импорта/);
  assert.doesNotMatch(updated, /data-action="export"/);
  ui.click('export');
  assert.equal(ui.downloads.length, 1);
  assert.deepEqual(ui.writes, []);
});

test('an open import preview stays bound to its original diary across storage events', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview();
  const changed = backupJSON([{ ...workout, distance: 700 }]);
  ui.changeStorage(changed);
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /Импорт отменён/);
  assert.equal(ui.storage.raw, changed);
  assert.deepEqual(ui.writes, []);
});

test('delete checks the content shown in the detail window even if its ID still exists', async t => {
  const ui = await openSettings(t, valid);
  ui.click('detail', 'swim');
  const changed = backupJSON([{ ...workout, comment: 'Изменено в другой вкладке' }]);
  ui.changeStorage(changed);
  ui.select('[data-action="delete"]').listeners.click();
  await ui.select('#confirm-delete').listeners.click();
  assert.match(ui.select('#delete-error').textContent, /Удаление отменено/);
  assert.equal(ui.storage.raw, changed);
  assert.deepEqual(ui.writes, []);
});

test('workout editor keeps local changes when storage changes without an event', async t => {
  const ui = await openSettings(t, valid);
  ui.click('edit', 'swim');
  ui.select('[name="date"]').value = workout.date;
  ui.select('[name="title"]').value = 'Мой черновик';
  ui.storage.raw = backupJSON([{ ...workout, title: 'Изменённая запись' }]);
  await ui.select('#workout-form').listeners.submit({ preventDefault() {} });
  assert.match(ui.select('#form-error').textContent, /другой вкладке/);
  assert.match(ui.html(), /workout-form/);
  assert.equal(ui.select('[name="title"]').value, 'Мой черновик');
  assert.match(ui.select('#app').innerHTML, /Изменённая запись/);
  assert.deepEqual(ui.writes, []);
});

test('quick result draft stays open and dirty when another tab edits the same workout', async t => {
  const timed = validateWorkout({ ...workout, blocks: [{ id: 'block', title: 'Блок', rounds: 1,
    exercises: [{ id: 'exercise', style: 'freestyle', distance: 50, description: '', technique: '',
      resultMode: 'best', results: [{ id: 'result', timeCs: 4000, round: null, repeat: null }] }] }] });
  const ui = await openSettings(t, backupJSON([timed]));
  ui.click('quick-results', 'swim', 'exercise');
  ui.select('.inline-results').listeners.input({ target: { name: 'result-time', value: '39.15' } });
  ui.changeStorage(backupJSON([{ ...timed, title: 'Другая версия' }]));
  await ui.select('#quick-results-form').listeners.submit({ preventDefault() {} });
  assert.match(ui.select('#quick-error').textContent, /другой вкладке/);
  assert.match(ui.html(), /quick-results-form/);
  assert.match(ui.select('.result-count').textContent, /39\.15/);
  let dirty = false;
  window.listeners.beforeunload({ preventDefault() { dirty = true; } });
  assert.equal(dirty, true);
  assert.deepEqual(ui.writes, []);
});
