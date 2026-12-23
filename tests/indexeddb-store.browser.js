import { createIndexedDBWorkoutStore } from '../src/indexeddb-store.js';
import { backupJSON, parseBackup, validateWorkout } from '../src/domain.js';
import { DiaryReadError, MIGRATION_KEY, STORAGE_KEY } from '../src/storage.js';
import { createDiaryStore, migrateToIndexedDB } from '../src/diary-migration.js';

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
// Each scenario uses a distinct namespace inside the temporary browser profile.
function migrationFixture(source = backupJSON([a, b])) {
  const { name, first } = fixture();
  const storage = {
    getItem: key => localStorage.getItem(name + ':' + key),
    setItem: (key, value) => localStorage.setItem(name + ':' + key, value),
  };
  if (source !== null) storage.setItem(STORAGE_KEY, source);
  const options = { name, getStorage: () => storage };
  return { name, storage, target: first, options, migrate: () => migrateToIndexedDB(options),
    open: () => createDiaryStore(options), source: () => storage.getItem(STORAGE_KEY),
    marker: () => storage.getItem(MIGRATION_KEY) };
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
  async 'startup does not migrate, explicit copy matches all fields, nested extras and order'() {
    const entry = structuredClone(a);
    entry.createdAt = '2020-02-03T13:00:00+03:00';
    entry.comment = 'Длинная серия';
    entry.legacy = { manualDurationCs: 120035 };
    entry.extra = { note: 'Данные расширения', flags: [true, false, null] };
    const block = entry.blocks[0], exercise = block.exercises[0];
    block.favorite = true;
    block.favoriteName = 'Серия';
    block.restBetweenCs = 1050;
    exercise.favoriteName = 'В ластах';
    exercise.results.push({ id: 'first', round: 1, repeat: 1, timeCs: 3899 });
    exercise.results[0].extra = { original: '0:38.71' };
    const original = backupJSON([entry, b]);
    const f = migrationFixture(original);
    const local = createDiaryStore({ ...f.options, getFactory() { throw new Error('Unexpected database open'); } });
    equal((await local.getAll()).workouts, parseBackup(original));
    equal(f.marker(), null);
    equal(await f.migrate(), { status: 'migrated', count: 2 });
    equal(f.source(), original);
    equal(await raw(f.name, records => records.getAll()), [b, entry]);
    const migrated = await f.open().getAll();
    equal(migrated.workouts, [entry, b]);
    equal(JSON.parse(await (await f.open().getBackup()).blob.text()).workouts, [entry, b]);
    equal(await f.migrate(), { status: 'already-migrated', count: 2 });
    equal(await f.open().getAll(), migrated);
    await rejects(local.saveWorkout(workout('old-tab')), /заблокирована/);
    await rejects(local.getBackup(), /прочитать/);
    equal(f.source(), original);
  },
  async 'v1 and v3 retain raw historical fields and use the established normalization on read'() {
    const timed = { id: 'v1', date: a.date, createdAt: a.createdAt, type: 'timed', distance: 100,
      duration: 108, style: 'freestyle', comment: 'Первая тренировка' };
    const rounds = structuredClone(a);
    const exercise = rounds.blocks[0].exercises[0];
    delete exercise.repeats;
    exercise.resultMode = 'rounds';
    delete exercise.results[0].repeat;
    for (const [version, entry] of [[1, timed], [3, rounds]]) {
      const source = JSON.stringify({ version, workouts: [entry] });
      const f = migrationFixture(source);
      await f.migrate();
      equal(f.source(), source);
      equal(await raw(f.name, records => records.getAll()), [entry]);
      equal((await f.open().getAll()).workouts, parseBackup(source));
    }
  },
  async 'v2 data stays exact on disk and reads with the original legacy result IDs and times'() {
    const old = { id: 'old', date: a.date, createdAt: a.createdAt, title: 'До обновления', comment: '',
      distance: null, duration: 360, style: '', exercises: [{ id: 'swim', distance: 100, style: 'freestyle',
        description: 'Разминка', timed: true, duration: 95, result: 91 }] };
    const original = JSON.stringify({ version: 2, workouts: [old] });
    const f = migrationFixture(original);
    await f.migrate();
    equal(await raw(f.name, records => records.getAll()), [old]);
    const [expected] = parseBackup(original);
    equal((await f.open().getAll()).workouts, [expected]);
    await f.open().saveWorkout(a);
    equal(parseBackup(await (await f.open().getRecoveryBackup()).text()), [expected, a]);
    await f.open().saveWorkout({ ...expected, title: 'После обновления' }, expected);
    equal((await f.open().getAll()).workouts, [{ ...expected, title: 'После обновления' }, a]);
    equal(f.source(), original);
  },
  async 'invalid JSON, duplicate IDs and invalid times never start a transfer'() {
    const invalid = structuredClone(a);
    invalid.blocks[0].exercises[0].results[0].timeCs = -1;
    for (const source of ['{', backupJSON([a, a]), backupJSON([invalid])]) {
      const f = migrationFixture(source);
      await rejects(f.migrate(), /JSON|идентификатор|Результат/);
      equal(f.source(), source);
      equal(f.marker(), null);
      equal((await f.target.getAll()).revision, null);
    }
    equal((await migrationFixture(null).migrate()).status, 'no-source');
  },
  async 'existing databases are never replaced, even if intentionally emptied'() {
    const f = migrationFixture();
    await f.target.saveWorkout(b);
    const before = await f.target.getAll();
    await rejects(f.migrate(), /Перезапись запрещена/);
    equal(await f.target.getAll(), before);
    await f.target.deleteWorkout(b);
    const emptied = await f.target.getAll();
    await rejects(f.migrate(), /Перезапись запрещена/);
    equal(await f.target.getAll(), emptied);
    equal(f.marker(), null);
  },
  async 'interruption after an insert rolls back all rows and retry is safe'() {
    const f = migrationFixture();
    const original = f.source();
    await intercept('add', (store, add, ...args) => {
      const req = add(...args);
      if (store.name === 'workouts') req.onsuccess = () => store.transaction.abort();
      return req;
    }, () => rejects(f.migrate(), /прервана/));
    equal(await f.target.getAll(), { workouts: [], revision: null });
    equal(f.marker(), null);
    equal(f.source(), original);
    await f.migrate();
    equal((await f.open().getAll()).workouts, [a, b]);
  },
  async 'abort after setting pending but before commit can be retried without any partial diary'() {
    const f = migrationFixture();
    const set = f.storage.setItem;
    let writer;
    await intercept('add', (store, add, ...args) => {
      writer = store.transaction;
      return add(...args);
    }, async () => {
      f.storage.setItem = (key, value) => {
        set(key, value);
        if (value.startsWith('pending:')) writer.abort();
      };
      await rejects(f.migrate(), /прервана/);
    });
    equal(f.marker().startsWith('pending:'), true);
    equal(await f.target.getAll(), { workouts: [], revision: null });
    await rejects(f.open().getAll(), /прочитать/);
    f.storage.setItem = set;
    await f.migrate();
    equal((await f.open().getAll()).workouts, [a, b]);
  },
  async 'interruption after commit resumes by verification without reinserting rows'() {
    const f = migrationFixture();
    const set = f.storage.setItem;
    f.storage.setItem = (key, value) => {
      if (value.startsWith('active:')) throw new DOMException('Interrupted', 'QuotaExceededError');
      set(key, value);
    };
    await rejects(f.migrate(), /Interrupted/);
    equal(f.marker().startsWith('pending:'), true);
    const committed = await f.target.getAll();
    equal(committed.workouts, [a, b]);
    await rejects(f.open().getAll(), /прочитать/);
    f.storage.setItem = set;
    await intercept('add', () => { throw new Error('Unexpected reinsert'); }, f.migrate);
    equal(await f.open().getAll(), committed);
  },
  async 'a one-centisecond difference in an inserted row aborts the migration'() {
    const f = migrationFixture();
    await intercept('add', (store, add, row, ...args) => {
      const copy = structuredClone(row);
      if (store.name === 'workouts') copy.blocks[0].exercises[0].results[0].timeCs++;
      return add(copy, ...args);
    }, () => rejects(f.migrate(), /не совпадает/));
    equal(await f.target.getAll(), { workouts: [], revision: null });
    equal(f.marker(), null);
  },
  async 'concurrent migration and a queued local writer cannot duplicate or overwrite a transfer'() {
    const f = migrationFixture();
    const local = f.open();
    const original = f.source();
    const [one, two, write] = await Promise.allSettled([f.migrate(), f.migrate(), local.saveWorkout(workout('next'))]);
    equal([one.value.status, two.value.status], ['migrated', 'already-migrated']);
    equal(write.status, 'rejected');
    equal(write.reason.message.includes('заблокирована'), true);
    equal(f.source(), original);
    equal((await f.open().getAll()).workouts, [a, b]);
  },
  async 'a source modified outside the lock before verification cancels the copy'() {
    const f = migrationFixture();
    const changed = backupJSON([b]);
    await intercept('add', (store, add, ...args) => {
      const req = add(...args);
      if (store.name === 'workouts') req.onsuccess = () => f.storage.setItem(STORAGE_KEY, changed);
      return req;
    }, () => rejects(f.migrate(), /другой вкладке/));
    equal(f.source(), changed);
    equal(f.marker(), null);
    equal((await f.target.getAll()).revision, null);
    await f.migrate();
    equal((await f.open().getAll()).workouts, [b]);
  },
  async 'no locks, denied access and open errors cannot activate a new backend'() {
    const f = migrationFixture();
    const original = f.source();
    await rejects(migrateToIndexedDB({ ...f.options, getLocks: () => null }), /Web Locks/);
    await rejects(migrateToIndexedDB({ ...f.options, getFactory() { throw new Error('Denied'); } }), /Denied/);
    await rejects(migrateToIndexedDB({ ...f.options, getStorage() { throw new Error('No access'); } }), /No access/);
    equal(f.marker(), null);
    equal(f.source(), original);
    equal((await f.open().getAll()).workouts, [a, b]);
  },
  async 'active empty, unavailable or missing IndexedDB never falls back to the old diary'() {
    const f = migrationFixture();
    const original = f.source();
    await f.migrate();
    const db = f.open();
    await db.replaceAll([], (await db.getAll()).revision);
    equal(await f.migrate(), { status: 'already-migrated', count: 0 });
    equal((await f.open().getAll()).workouts, []);
    const denied = createDiaryStore({ ...f.options, getFactory() { throw new Error('Denied'); } });
    await rejects(denied.getAll(), /прочитать/);
    await rejects(denied.getBackup(), /прочитать/);
    await new Promise((resolve, reject) => {
      const drop = indexedDB.deleteDatabase(f.name);
      drop.onsuccess = resolve;
      drop.onerror = () => reject(drop.error);
    });
    await rejects(f.migrate(), /прочитать/);
    await rejects(f.open().getAll(), /прочитать/);
    await rejects(f.open().saveWorkout(a), /прочитать/);
    equal(f.source(), original);
  },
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
