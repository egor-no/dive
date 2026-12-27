import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { backupJSON, parseBackup, validateWorkout } from '../src/domain.js';
import { createWorkoutStore, DiaryReadError, MIGRATION_KEY, STORAGE_KEY } from '../src/storage.js';
import { isolatedSnapshots } from './isolated-snapshots.js';

const workout = id => validateWorkout({
  id, date: '2020-02-03', createdAt: '2020-02-03T10:00:00Z', title: 'Серия', comment: '',
  blocks: [{ id: `block-${id}`, title: 'Заплывы', rounds: 2, exercises: [{
    id: `exercise-${id}`, style: 'freestyle', distance: 50, repeats: 2, technique: 'В ластах', description: '',
    resultMode: 'each', results: [{ id: `result-${id}`, round: 2, repeat: 1, timeCs: 3871 }],
  }] }],
});

function fixture(raw = null) {
  let queue = Promise.resolve(), locked = false;
  const storage = {
    raw, writes: 0,
    getItem(key) { if (key === MIGRATION_KEY) return null; assert.equal(key, STORAGE_KEY); return this.raw; },
    setItem(key, value) {
      assert.equal(key, STORAGE_KEY);
      assert.equal(locked, true);
      this.raw = value;
      this.writes++;
    },
  };
  const locks = {
    request(key, options, task) {
      assert.equal(key, STORAGE_KEY);
      assert.equal(options.mode, 'exclusive');
      const result = queue.then(async () => {
        locked = true;
        try { return await task(); } finally { locked = false; }
      });
      queue = result.catch(() => {});
      return result;
    },
  };
  const events = new EventTarget();
  const factory = isolatedSnapshots();
  const open = () => createWorkoutStore({ getStorage: () => storage, getLocks: () => locks, getFactory: () => factory, events });
  return { storage, events, open };
}

test('stage 5 JSON v4 imports and exports unchanged apart from the export timestamp', async () => {
  // Fixed synthetic export from stage 5. Never regenerate it from the current serializer.
  const raw = await readFile(new URL('./stable-v4.json', import.meta.url), 'utf8');
  const stable = JSON.parse(raw);
  assert.equal(stable.version, 4);
  const { open } = fixture();
  const store = open();
  await store.replaceAll(parseBackup(raw), (await store.getAll()).revision);
  assert.deepEqual((await open().getAll()).workouts, stable.workouts);
  const exported = JSON.parse(await (await open().getBackup()).blob.text());
  assert.equal(new Date(exported.exportedAt).toISOString(), exported.exportedAt);
  assert.deepEqual(exported, { ...stable, exportedAt: exported.exportedAt });
});

test('a readable local diary above the count limit stays available for emergency export and cannot be replaced', async () => {
  const entry = workout('original');
  const raw = backupJSON(Array.from({ length: 10001 }, (_, i) => ({ ...entry, id: 'entry-' + i })), { compact: true });
  const { open, storage } = fixture(raw);
  const store = open();
  const current = await store.getAll();
  assert.equal(current.oversized, true);
  assert.equal(current.workouts.length, 10001);
  assert.equal(await (await store.getRecoveryBackup()).text(), raw);
  await assert.rejects(store.replaceAll([], raw), /10 000/);
  assert.equal(storage.writes, 0);
  assert.equal(storage.raw, raw);
});

test('async store keeps both concurrent additions, protects stale edits and returns the transaction history', async () => {
  const { open, storage } = fixture();
  const first = open(), second = open();
  const a = workout('a'), b = workout('b');
  assert.deepEqual((await first.getAll()).workouts, []);
  const [, saved] = await Promise.all([first.saveWorkout(a), second.saveWorkout(b)]);
  assert.deepEqual(saved.previous, [a]);
  assert.deepEqual(saved.workouts, [a, b]);
  const updated = { ...a, comment: 'Изменено' };
  await second.saveWorkout(updated, a);
  await assert.rejects(first.saveWorkout(a, a), /Сохранение отменено/);
  await assert.rejects(first.deleteWorkout(a), /Удаление отменено/);
  const removed = await first.deleteWorkout(updated);
  assert.deepEqual(removed.previous, [updated, b]);
  assert.deepEqual((await open().getAll()).workouts, [b]);
  assert.equal(storage.writes, 4);
});

test('backup reads the latest snapshot without advancing an earlier import revision', async () => {
  const a = workout('a'), b = workout('b');
  const { open, storage } = fixture(backupJSON([a]));
  const store = open();
  const preview = await store.getAll();
  await open().saveWorkout(b);
  const backup = await store.getBackup();
  assert.deepEqual(JSON.parse(await backup.blob.text()).workouts, [a, b]);
  await assert.rejects(store.replaceAll([], preview.revision), /Импорт отменён/);
  await assert.rejects(store.replaceAll([]), /Нет доступа/);
  assert.equal(storage.writes, 1);
  await store.replaceAll([b], backup.revision);
  assert.deepEqual((await store.getAll()).workouts, [b]);
});

test('a damaged diary requires explicit replacement of the exact previewed source', async () => {
  const damaged = ' {"workouts": [\n';
  const { storage, open } = fixture(damaged);
  const store = open();
  let revision;
  await assert.rejects(store.getAll(), error => {
    assert.ok(error instanceof DiaryReadError);
    assert.equal(error.canRecover, true);
    revision = error.revision;
    return true;
  });
  await assert.rejects(store.getBackup(), DiaryReadError);
  await assert.rejects(store.saveWorkout(workout('a')));
  assert.equal(await (await store.getRecoveryBackup()).text(), damaged);
  storage.raw = damaged + ' ';
  await assert.rejects(store.replaceAll([], revision), /Импорт отменён/);
  assert.equal(storage.writes, 0);
  storage.raw = damaged;
  await store.replaceAll([workout('b')], revision);
  assert.deepEqual((await open().getAll()).workouts, [workout('b')]);
});

test('a blocked storage getter leaves no usable revision or recovery download', async () => {
  const store = createWorkoutStore({ getStorage() { throw new DOMException('Denied', 'SecurityError'); } });
  await assert.rejects(store.getAll(), { revision: undefined, canRecover: false });
  await assert.rejects(store.getBackup(), DiaryReadError);
  assert.equal(await store.getRecoveryBackup(), null);
  await assert.rejects(store.replaceAll([], undefined), /Нет доступа/);
});

test('the store notifies only on diary changes or a storage clear and supports unsubscribe', () => {
  const { events, open } = fixture();
  let calls = 0;
  const unsubscribe = open().subscribe(() => calls++);
  const notify = key => events.dispatchEvent(Object.assign(new Event('storage'), { key }));
  notify('unrelated');
  assert.equal(calls, 0);
  notify(STORAGE_KEY);
  notify(null);
  assert.equal(calls, 2);
  unsubscribe();
  notify(STORAGE_KEY);
  assert.equal(calls, 2);
});
