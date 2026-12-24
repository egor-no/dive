import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiarySession } from '../src/diary-session.js';
import { DiaryReadError } from '../src/storage.js';

const first = { id: 'first', title: 'Старт' };
const next = { id: 'next', title: 'Финиш' };

test('a delayed read cannot roll back a completed save or the revision shown for import', async () => {
  let notify;
  const changes = [];
  const store = {
    subscribe(listener) { notify = listener; },
    getAll: () => ({ workouts: [first], revision: 1 }),
    saveWorkout: () => ({ previous: [first], workouts: [first, next], revision: 3 }),
  };
  const diary = createDiarySession(store, change => changes.push(change));
  await diary.start();
  let resolveRead;
  store.getAll = () => new Promise(resolve => { resolveRead = resolve; });
  const pending = notify();
  assert.deepEqual(await diary.persist({ after: next }), [first]);
  resolveRead({ workouts: [first], revision: 2 });
  await pending;
  assert.equal(diary.revision, 3);
  assert.deepEqual(diary.workouts, [first, next]);
  assert.deepEqual(changes, [{ initial: true }]);
});

test('demo edits and exports stay isolated while the real diary updates in another tab', async () => {
  let notify;
  const store = {
    subscribe(listener) { notify = listener; },
    getAll: () => ({ workouts: [first], revision: 1 }),
  };
  const diary = createDiarySession(store, () => {});
  await diary.start();
  diary.setDemo(true, '2025-06-30');
  const before = diary.workouts[0];
  const after = { ...before, title: 'Пример' };
  await diary.persist({ before, after });
  store.getAll = () => ({ workouts: [next], revision: 2 });
  await notify();
  assert.deepEqual(diary.realWorkouts, [next]);
  assert.deepEqual(diary.workouts[0], after);
  assert.deepEqual(JSON.parse(await (await diary.getBackup()).text()).workouts, diary.workouts);
  await assert.rejects(diary.persist({ type: 'import', workouts: [] }), /примера/);
  diary.setDemo(false);
  assert.deepEqual(diary.workouts, [next]);
  assert.equal(diary.revision, 2);
});

test('read failure blocks ordinary writes and export until confirmed replacement succeeds', async () => {
  const store = {
    subscribe() {},
    getAll() { throw new DiaryReadError(new Error('damaged'), 'raw'); },
    getRecoveryBackup: () => null,
    replaceAll(workouts, revision) {
      assert.equal(revision, 'raw');
      return { workouts, revision: 'recovered', previous: [] };
    },
  };
  const diary = createDiarySession(store, () => {});
  await diary.start();
  assert.equal(diary.canRecover, true);
  assert.equal(await diary.getBackup(), null);
  await assert.rejects(diary.persist({ after: next }), /восстановите/);
  assert.equal(await diary.getRecoveryBackup(), null);
  assert.equal(diary.canRecover, false);
  await diary.persist({ type: 'import', workouts: [next], expectedRevision: diary.revision });
  assert.equal(diary.storageError, '');
  assert.equal(diary.revision, 'recovered');
  assert.deepEqual(diary.workouts, [next]);
});
