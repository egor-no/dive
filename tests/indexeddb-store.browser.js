import { createIndexedDBWorkoutStore } from '../src/indexeddb-store.js';
import { parseBackup, validateWorkout } from '../src/domain.js';
import { DiaryReadError } from '../src/storage.js';

const workout = id => validateWorkout({
  id, date: '2020-02-03', createdAt: '2020-02-03T10:00:00Z', title: 'Серия', comment: '',
  blocks: [{ id: 'block', title: 'Заплывы', rounds: 2, exercises: [{
    id: 'exercise', distance: 50, style: 'freestyle', technique: 'В ластах', description: '', repeats: 2,
    resultMode: 'each', results: [{ id: 'result', round: 2, repeat: 1, timeCs: 3871 }],
  }] }],
});
const a = workout('z'), b = workout('a');
function fixture() {
  const name = 'nyrok-test-' + crypto.randomUUID();
  const open = () => createIndexedDBWorkoutStore({ name });
  return { name, open, first: open(), second: open() };
}
function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error('Expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
  }
}
async function rejects(task, pattern) {
  try { await task; }
  catch (error) {
    if (!pattern.test(error.message)) throw error;
    return error;
  }
  throw new Error('Expected rejection: ' + pattern);
}
function raw(name, action) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['workouts', 'meta'], 'readwrite');
      tx.onabort = () => reject(tx.error);
      try {
        const result = action(tx.objectStore('workouts'), db);
        tx.oncomplete = () => resolve(result.result);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

// Inject faults into native requests only inside the isolated test page.
async function intercept(method, handler, run, proto = IDBObjectStore.prototype) {
  const original = proto[method];
  proto[method] = function (...args) { return handler(this, original.bind(this), ...args); };
  try { await run(); } finally { proto[method] = original; }
}

export const cases = {
  async 'v1 stores individual workouts by ID, preserves order and returns previous data'() {
    const { name, first, open } = fixture();
    const empty = await first.getAll();
    equal(empty.workouts, []);
    const saved = await first.replaceAll([a, b], empty.revision);
    equal(await open().getAll(), { workouts: [a, b], revision: saved.revision });
    equal(await raw(name, (store, db) => {
      equal(db.version, 1);
      equal(store.keyPath, 'id');
      return store.getAll();
    }), [b, a]);
    const edited = { ...a, title: 'Изменено' };
    const result = await first.saveWorkout(edited, a);
    equal(result.previous, [a, b]);
    equal(result.workouts, [edited, b]);
    equal((await first.deleteWorkout(edited)).previous, [edited, b]);
    equal((await open().getAll()).workouts, [b]);
  },
  async 'simultaneous inserts on different connections preserve both workouts'() {
    const { first, second } = fixture();
    const writes = await Promise.all([first.saveWorkout(a), second.saveWorkout(b)]);
    equal(writes.map(item => item.previous.length).sort(), [0, 1]);
    equal((await first.getAll()).workouts.map(item => item.id).sort(), ['a', 'z']);
    await rejects(first.saveWorkout(a), /идентификатором/);
  },
  async 'competing edits have one winner and stale deletion is rejected'() {
    const { first, second } = fixture();
    await first.saveWorkout(a);
    const edits = await Promise.allSettled([first.saveWorkout({ ...a, title: 'Утро' }, a),
      second.saveWorkout({ ...a, title: 'Вечер' }, a)]);
    equal(edits.map(edit => edit.status).sort(), ['fulfilled', 'rejected']);
    equal(edits.find(edit => edit.status === 'rejected').reason.message.includes('Сохранение отменено'), true);
    await rejects(first.deleteWorkout(a), /Удаление отменено/);
    const { workouts, revision } = edits.find(edit => edit.status === 'fulfilled').value;
    equal(await first.getAll(), { workouts, revision });
  },
  async 'backup reads current data and does not authorize replacement after another write'() {
    const { first, second } = fixture();
    const saved = await first.saveWorkout(a);
    await second.saveWorkout(b);
    const backup = await first.getBackup();
    equal(parseBackup(await backup.blob.text()), [a, b]);
    await rejects(first.replaceAll([], saved.revision), /Импорт отменён/);
    await rejects(first.replaceAll([]), /Нет доступа/);
    equal((await first.getAll()).workouts, [a, b]);
    await first.replaceAll([], backup.revision);
    equal((await second.getAll()).workouts, []);
  },
  async 'two simultaneous imports cannot both replace the same revision'() {
    const { first, second } = fixture();
    const { revision } = await first.getAll();
    const writes = await Promise.allSettled([first.replaceAll([a], revision), second.replaceAll([b], revision)]);
    equal(writes.map(item => item.status).sort(), ['fulfilled', 'rejected']);
    equal((await second.getAll()).workouts, writes.find(item => item.status === 'fulfilled').value.workouts);
  },
  async 'invalid data, duplicate IDs and too many entries leave the original intact'() {
    const { first } = fixture();
    await first.saveWorkout(a);
    const before = await first.getAll();
    await rejects(first.replaceAll([b, b], before.revision), /уникальны/);
    await rejects(first.replaceAll(Array(10001).fill(null), before.revision), /10 000/);
    await rejects(first.saveWorkout({ ...b, date: '2001-02-30' }), /дату/);
    await rejects(first.saveWorkout(b, a), /идентификатор/);
    equal(await first.getAll(), before);
  },
  async 'writes are acknowledged only after complete, and listeners see committed data'() {
    const { first, second } = fixture();
    let completed = false, count = 0;
    let unsubscribe;
    const notice = new Promise(resolve => {
      unsubscribe = second.subscribe(() => { count++; resolve(second.getAll()); });
    });
    // Register before the adapter's handler. Promise continuations can run
    // between two listeners of the same native event.
    await intercept('transaction', (db, create, ...args) => {
      const tx = create(...args);
      if (tx.mode === 'readwrite') tx.addEventListener('complete', () => { completed = true; });
      return tx;
    }, async () => {
      await first.saveWorkout(a);
      equal(completed, true);
    }, IDBDatabase.prototype);
    equal((await notice).workouts, [a]);
    unsubscribe();
    await first.saveWorkout(b);
    equal(count, 1);
  },
  async 'abort after clear and successful insertion rolls back the entire replacement'() {
    const { first, open } = fixture();
    await first.saveWorkout(a);
    const before = await first.getAll();
    let inserted = false;
    await intercept('add', (store, add, ...args) => {
      const request = add(...args);
      request.onsuccess = () => { inserted = true; store.transaction.abort(); };
      return request;
    }, () => rejects(first.replaceAll([b, workout('third')], before.revision), /прервана/));
    equal(inserted, true);
    equal(await open().getAll(), before);
  },
  async 'native request error after clear rolls back all changes'() {
    const { first, open } = fixture();
    await first.saveWorkout(a);
    const before = await first.getAll();
    await intercept('add', (store, add) => add(b), async () => {
      const error = await rejects(first.replaceAll([a, b], before.revision), /./);
      equal(error.name, 'ConstraintError');
    });
    equal(await open().getAll(), before);
  },
  async 'synchronous quota error when queueing metadata aborts pending writes'() {
    const { first } = fixture();
    await first.saveWorkout(a);
    const before = await first.getAll();
    await intercept('put', (store, put, ...args) => {
      if (store.name === 'meta') throw new DOMException('Full', 'QuotaExceededError');
      return put(...args);
    }, () => rejects(first.saveWorkout(b), /недостаточно места/));
    equal(await first.getAll(), before);
  },
  async 'damaged data cannot be silently overwritten and recovery checks the exact source'() {
    const { name, first } = fixture();
    const valid = await first.saveWorkout(a);
    const damaged = { ...a, date: 'invalid' };
    await raw(name, records => records.put(damaged));
    const failure = await rejects(first.getAll(), /прочитать/);
    equal(failure instanceof DiaryReadError && failure.canRecover, true);
    await rejects(first.getBackup(), /прочитать/);
    await rejects(first.saveWorkout(b), /прочитать/);
    await rejects(first.replaceAll([], valid.revision), /Импорт отменён/);
    equal(JSON.parse(await (await first.getRecoveryBackup()).text()).workouts, [damaged]);
    await raw(name, records => records.put({ ...damaged, title: 'Изменено' }));
    await rejects(first.replaceAll([], failure.revision), /Импорт отменён/);
    const current = await rejects(first.getAll(), /прочитать/);
    await first.replaceAll([b], current.revision);
    equal((await first.getAll()).workouts, [b]);
  },
  async 'a broken order index cannot hide existing rows or authorize a stale import'() {
    const { name, first } = fixture();
    const saved = await first.saveWorkout(a);
    await raw(name, records => records.transaction.objectStore('meta').delete('diary'));
    await rejects(first.getAll(), /прочитать/);
    await rejects(first.replaceAll([], saved.revision), /Импорт отменён/);
    await rejects(first.deleteWorkout(a), /прочитать/);
    equal(JSON.parse(await (await first.getRecoveryBackup()).text()).workouts, [a]);
  },
  async 'a newer schema is neither downgraded nor overwritten'() {
    const { name, first } = fixture();
    const saved = await first.saveWorkout(a);
    await new Promise((resolve, reject) => {
      const upgrade = indexedDB.open(name, 2);
      upgrade.onerror = () => reject(upgrade.error);
      upgrade.onsuccess = () => { upgrade.result.close(); resolve(); };
    });
    const error = await rejects(first.getAll(), /прочитать/);
    equal(error.cause.name, 'VersionError');
    const write = await rejects(first.replaceAll([b], saved.revision), /./);
    equal(write.name, 'VersionError');
    equal(await raw(name, (store, db) => {
      equal(db.version, 2);
      return store.getAll();
    }), [a]);
  },
  async 'unavailable IndexedDB is not an empty diary'() {
    const store = createIndexedDBWorkoutStore({ getFactory() { throw new DOMException('Denied', 'SecurityError'); } });
    const error = await rejects(store.getAll(), /прочитать/);
    equal(error.canRecover, false);
    equal(error.revision, undefined);
    equal(await store.getRecoveryBackup(), null);
    await rejects(store.saveWorkout(a), /запретил/);
  },
};
