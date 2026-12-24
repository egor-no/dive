import { createIndexedDBWorkoutStore } from '../src/indexeddb-store.js';
import { backupJSON, parseBackup, validateWorkout } from '../src/domain.js';
import { DiaryReadError, MIGRATION_KEY, STORAGE_KEY } from '../src/storage.js';
import { createDiaryStore, migrateToIndexedDB } from '../src/diary-migration.js';
import { makeSnapshot, snapshotArchive, SNAPSHOT_BYTES, SNAPSHOT_LIMIT } from '../src/diary-snapshots.js';
import { favoriteLibrary } from '../src/favorites.js';
import { statisticsData } from '../src/statistics.js';
import { monthlyReport } from '../src/monthly-summary.js';
import { yearlyReport } from '../src/yearly-summary.js';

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
    removeItem: key => localStorage.removeItem(name + ':' + key),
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
function raw(name, action, table = 'workouts') {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction([...new Set(['workouts', 'meta', table])], 'readwrite');
      tx.onabort = () => reject(tx.error);
      try {
        const result = action(tx.objectStore(table), db);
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
  async 'trash preserves the entire workout and excludes it from all active views and JSON'() {
    const original = structuredClone(a);
    original.comment = 'Техника с доской';
    const block = original.blocks[0];
    block.favorite = true;
    block.favoriteName = 'Любимый блок';
    block.exercises[0].favorite = true;
    block.exercises[0].results.push({ id: 'other', round: 1, repeat: 2, timeCs: 3923 });
    block.exercises[0].results[0].extra = { note: 'Не потерять' };
    for (const migrate of [false, true]) {
      const f = migrationFixture(backupJSON([original]));
      if (migrate) await f.migrate();
      const store = f.open();
      const before = await store.getAll();
      await store.deleteWorkout(before.workouts[0]);
      const [entry] = await f.open().listTrash();
      equal(Number.isFinite(Date.parse(entry.deletedAt)), true);
      equal(entry.workout, parseBackup(backupJSON([original]))[0]);
      const [stored] = await raw(f.name, table => table.getAll(), 'trash');
      equal(stored.workout, original);
      equal(stored.workoutId, original.id);
      const current = (await f.open().getAll()).workouts;
      equal(current, []);
      equal(parseBackup(await (await store.getBackup()).blob.text()), []);
      const stats = statisticsData(current, 'all', '2021-01-01');
      equal([stats.stats.distance, stats.records, stats.favorites], [0, [], []]);
      equal(favoriteLibrary(current), []);
      equal(favoriteLibrary(current, 'exercise'), []);
      equal(monthlyReport(current, '2020-02', '2021-01-01').trainingCount, 0);
      equal(yearlyReport(current, 2020, '2021-01-01').newRecords, 0);
      const restored = await store.restoreWorkout(entry.trashId);
      equal(restored.workouts, before.workouts);
      equal((await f.open().getAll()).workouts, before.workouts);
      equal(await store.listTrash(), []);
      equal(migrate ? await raw(f.name, table => table.get(original.id)) : JSON.parse(f.source()).workouts[0], original);
      const [live] = restored.workouts;
      await store.saveWorkout({ ...live, comment: 'Снова в дневнике' }, live);
      equal((await f.open().getAll()).workouts[0].comment, 'Снова в дневнике');
    }
  },
  async 'failed or aborted trash insertion never removes the active workout'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const before = await f.open().getAll();
      for (const abort of [false, true]) {
        await intercept('add', (store, add, ...args) => {
          if (store.name !== 'trash') return add(...args);
          if (!abort) throw new DOMException('Full', 'QuotaExceededError');
          const request = add(...args);
          request.onsuccess = () => store.transaction.abort();
          return request;
        }, () => rejects(f.open().deleteWorkout(a), /Full|места|прервана/));
        equal(await f.open().getAll(), before);
        equal(await f.open().listTrash(), []);
      }
    }
  },
  async 'concurrent deletions and restorations have one winner and preserve unrelated updates'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const first = f.open(), second = f.open();
      const edited = { ...a, comment: 'Другая вкладка' };
      await second.saveWorkout(edited, a);
      await rejects(first.deleteWorkout(a), /Удаление отменено/);
      equal(await first.listTrash(), []);
      const race = async tasks => equal((await Promise.allSettled(tasks)).map(row => row.status).sort(), ['fulfilled', 'rejected']);
      await race([first.deleteWorkout(edited), second.deleteWorkout(edited)]);
      const entries = await first.listTrash();
      equal(entries.length, 1);
      const { trashId } = entries[0];
      await second.saveWorkout(workout('other'));
      await race([first.restoreWorkout(trashId), second.restoreWorkout(trashId)]);
      equal((await first.getAll()).workouts, [edited, b, workout('other')]);
      equal(await first.listTrash(), []);
    }
  },
  async 'restoration refuses an occupied ID, including the same workout brought back by import'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const store = f.open();
      const removed = await store.deleteWorkout(a);
      const [entry] = await store.listTrash();
      await f.open().replaceAll([a, b], removed.revision);
      await rejects(store.restoreWorkout(entry.trashId), /уже есть/);
      await f.open().saveWorkout({ ...a, title: 'Другая запись' }, a);
      const before = await store.getAll();
      await rejects(store.restoreWorkout(entry.trashId), /уже есть/);
      equal(await store.getAll(), before);
      equal(await store.listTrash(), [entry]);
    }
  },
  async 'failed localStorage writes leave the workout on the original side of the move'() {
    const f = migrationFixture();
    const set = f.storage.setItem;
    const deny = () => { throw new DOMException('Full', 'QuotaExceededError'); };
    f.storage.setItem = deny;
    await rejects(f.open().deleteWorkout(a), /недостаточно места/);
    equal((await f.open().getAll()).workouts, [a, b]);
    equal(await f.open().listTrash(), []);
    f.storage.setItem = set;
    await f.open().deleteWorkout(a);
    const [entry] = await f.open().listTrash();
    f.storage.setItem = deny;
    await rejects(f.open().restoreWorkout(entry.trashId), /недостаточно места/);
    equal((await f.open().getAll()).workouts, [b]);
    equal(await f.open().listTrash(), [entry]);
  },
  async 'a new tab settles interrupted localStorage moves on both sides of the final write'() {
    const f = migrationFixture();
    const stopCleanup = (method, task) => intercept(method, (store, run, ...args) => {
      if (store.name === 'trash') throw new Error('Interrupted');
      return run(...args);
    }, task);
    await stopCleanup('put', () => f.open().deleteWorkout(a));
    equal((await raw(f.name, store => store.getAll(), 'trash'))[0].pending, 1);
    const [entry] = await f.open().listTrash();
    equal(entry.workout, a);
    await stopCleanup('delete', () => f.open().restoreWorkout(entry.trashId));
    equal((await raw(f.name, store => store.getAll(), 'trash'))[0].pending, 1);
    equal(await f.open().listTrash(), []);
    equal((await f.open().getAll()).workouts, [a, b]);
  },
  async 'aborting IndexedDB restoration after workout insertion rolls back both stores'() {
    const { first, second } = fixture();
    await first.saveWorkout(a);
    await first.deleteWorkout(a);
    const [entry] = await first.listTrash();
    const before = await first.getAll();
    await intercept('add', (store, add, ...args) => {
      const request = add(...args);
      if (store.name === 'workouts') request.onsuccess = () => store.transaction.abort();
      return request;
    }, () => rejects(first.restoreWorkout(entry.trashId), /прервана/));
    equal(await second.getAll(), before);
    equal(await second.listTrash(), [entry]);
  },
  async 'a one-centisecond mismatch in trash or restored data rolls back the entire move'() {
    const { first } = fixture();
    await first.saveWorkout(a);
    const corrupt = (target, action) => intercept('add', (store, add, value) => {
      if (store.name !== target) return add(value);
      const copy = structuredClone(value);
      const changed = target === 'trash' ? copy.workout : copy;
      changed.blocks[0].exercises[0].results[0].timeCs++;
      return add(copy);
    }, action);
    await corrupt('trash', () => rejects(first.deleteWorkout(a), /прервана/));
    equal((await first.getAll()).workouts, [a]);
    equal(await first.listTrash(), []);
    await first.deleteWorkout(a);
    const [entry] = await first.listTrash();
    await corrupt('workouts', () => rejects(first.restoreWorkout(entry.trashId), /прервана/));
    equal((await first.getAll()).workouts, []);
    equal(await first.listTrash(), [entry]);
  },
  async 'legacy timed rows restore with their original result identifiers and times'() {
    const old = { id: 'old', date: a.date, createdAt: a.createdAt, type: 'timed',
      distance: 100, duration: 108, style: 'freestyle', comment: 'Тест' };
    const original = JSON.stringify({ version: 1, workouts: [old] });
    for (const migrate of [false, true]) {
      const f = migrationFixture(original);
      if (migrate) await f.migrate();
      await f.open().deleteWorkout(parseBackup(original)[0]);
      const [entry] = await f.open().listTrash();
      equal(entry.workout, parseBackup(original)[0]);
      await f.open().restoreWorkout(entry.trashId);
      equal((await f.open().getAll()).workouts, parseBackup(original));
      if (migrate) equal(await raw(f.name, table => table.get(old.id)), old);
    }
  },
  async 'purge and clear do not affect newer deletions or the active diary'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const store = f.open();
      await store.deleteWorkout(a);
      const [old] = await store.listTrash();
      await f.open().deleteWorkout(b);
      await rejects(store.clearTrash([old.trashId]), /изменилась/);
      equal((await store.listTrash()).length, 2);
      await store.purgeWorkout(old.trashId);
      await store.saveWorkout(a);
      await store.deleteWorkout(a);
      await rejects(store.purgeWorkout(old.trashId), /изменилась/);
      const entries = await store.listTrash();
      equal(entries.length, 2);
      await store.clearTrash(entries.map(row => row.trashId));
      equal(await store.listTrash(), []);
      equal((await store.getAll()).workouts, []);
    }
  },
  async 'the 30-day cutoff blocks restoration and removes expired rows only'() {
    const f = migrationFixture();
    await f.open().deleteWorkout(a);
    await f.open().deleteWorkout(b);
    const rows = await raw(f.name, store => store.getAll(), 'trash');
    const old = rows.find(row => row.workoutId === a.id);
    old.deletedAt = new Date(Date.now() - 30 * 86400000).toISOString();
    await raw(f.name, store => store.put(old), 'trash');
    await rejects(f.open().restoreWorkout(old.trashId), /изменилась/);
    await f.open().pruneTrash();
    equal((await raw(f.name, store => store.getAll(), 'trash')).map(row => row.workoutId), [b.id]);
    await f.migrate();
    const [entry] = await f.open().listTrash();
    await f.open().restoreWorkout(entry.trashId);
    equal((await f.open().getAll()).workouts, [b]);
  },
  async 'local import saves the exact previous source, restore is reversible and export stays v4'() {
    const original = backupJSON([a, b]);
    const f = migrationFixture(original);
    const local = f.open();
    const saved = await local.replaceAll([b], original);
    const [entry] = await f.open().listSnapshots();
    equal([entry.reason, entry.count, Number.isFinite(Date.parse(entry.createdAt))], ['import', 2, true]);
    equal(await (await local.getSnapshotSource(entry.id)).text(), original);
    equal((await local.previewSnapshot(entry.id)).workouts, [a, b]);
    const restored = await f.open().restoreSnapshot(entry.id, saved.revision);
    equal(f.source(), original);
    equal(restored.workouts, [a, b]);
    const [undo] = await local.listSnapshots();
    equal([undo.reason, undo.count], ['restore', 1]);
    await local.restoreSnapshot(undo.id, restored.revision);
    const exported = JSON.parse(await (await local.getBackup()).blob.text());
    equal([exported.version, exported.workouts], [4, [b]]);
    equal(f.marker(), null);
  },
  async 'local snapshots survive explicit migration and can be restored without updating the old diary'() {
    const f = migrationFixture();
    await f.open().replaceAll([a], f.source());
    const [entry] = await f.open().listSnapshots();
    const local = f.source();
    await f.migrate();
    const db = f.open();
    await db.restoreSnapshot(entry.id, (await db.getAll()).revision);
    equal((await f.open().getAll()).workouts, [a, b]);
    equal(f.source(), local);
    const [undo] = await db.listSnapshots();
    equal((await db.previewSnapshot(undo.id)).workouts, [a]);
  },
  async 'snapshot write failures block import and restore in both backends'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const store = f.open();
      const saved = await store.replaceAll([b], (await store.getAll()).revision);
      const before = await store.listSnapshots();
      await intercept('add', (table, add, ...args) => {
        if (table.name === 'snapshots') throw new DOMException('Full', 'QuotaExceededError');
        return add(...args);
      }, async () => {
        await rejects(store.replaceAll([], saved.revision), /обязательный снимок|недостаточно места/);
        await rejects(store.restoreSnapshot(before[0].id, saved.revision), /обязательный снимок|недостаточно места/);
      });
      equal(await f.open().getAll(), { workouts: [b], revision: saved.revision });
      equal(await store.listSnapshots(), before);
    }
  },
  async 'a failed localStorage write in a full archive preserves the oldest selected snapshot for retry'() {
    const f = migrationFixture();
    const store = f.open();
    for (let i = 0; i < SNAPSHOT_LIMIT; i++) await store.replaceAll([workout('day-' + i)], f.source());
    const oldest = (await store.listSnapshots()).at(-1);
    const current = f.source();
    const set = f.storage.setItem;
    f.storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
    await rejects(store.restoreSnapshot(oldest.id, current), /недостаточно места/);
    equal(f.source(), current);
    equal((await store.listSnapshots()).length, SNAPSHOT_LIMIT);
    equal((await store.previewSnapshot(oldest.id)).workouts, [a, b]);
    f.storage.setItem = set;
    await store.restoreSnapshot(oldest.id, current);
    equal((await store.getAll()).workouts, [a, b]);
  },
  async 'aborting the snapshot transaction prevents a localStorage replacement'() {
    const f = migrationFixture();
    const current = f.source();
    await intercept('add', (store, add, ...args) => {
      const request = add(...args);
      if (store.name === 'snapshots') request.onsuccess = () => store.transaction.abort();
      return request;
    }, () => rejects(f.open().replaceAll([], current), /обязательный снимок/));
    equal(f.source(), current);
    equal(await f.open().listSnapshots(), []);
  },
  async 'read-back mismatch inside restore aborts the diary and snapshot transaction'() {
    const { first } = fixture();
    const saved = await first.saveWorkout(a);
    const empty = await first.replaceAll([], saved.revision);
    const before = await first.listSnapshots();
    await intercept('add', (store, add, row) =>
      add(store.name === 'workouts' ? { ...row, comment: 'Изменено' } : row),
    () => rejects(first.restoreSnapshot(before[0].id, empty.revision), /не совпадают/));
    equal(await first.getAll(), { workouts: [], revision: empty.revision });
    equal(await first.listSnapshots(), before);
  },
  async 'interrupted IndexedDB restore rolls back the new snapshot, all rows and revision'() {
    const { first, second } = fixture();
    const initial = await first.replaceAll([a, b], null);
    const saved = await first.replaceAll([b], initial.revision);
    const before = await first.listSnapshots();
    let interrupted = false;
    await intercept('add', (table, add, ...args) => {
      const request = add(...args);
      if (table.name === 'workouts') request.onsuccess = () => { interrupted = true; table.transaction.abort(); };
      return request;
    }, () => rejects(first.restoreSnapshot(before[0].id, saved.revision), /прервана/));
    equal(interrupted, true);
    equal(await second.getAll(), { workouts: [b], revision: saved.revision });
    equal(await second.listSnapshots(), before);
    await second.restoreSnapshot(before[0].id, saved.revision);
    equal((await first.getAll()).workouts, [a, b]);
    const [undo] = await first.listSnapshots();
    equal((await first.previewSnapshot(undo.id)).workouts, [b]);
  },
  async 'a valid-looking time changed in a snapshot fails checksum verification'() {
    const { name, first } = fixture();
    const initial = await first.saveWorkout(a);
    const saved = await first.replaceAll([], initial.revision);
    const [entry] = await first.listSnapshots();
    const row = await raw(name, store => store.get(entry.id), 'snapshots');
    row.data = row.data.replace('3871', '3872');
    await raw(name, store => store.put(row), 'snapshots');
    await rejects(first.previewSnapshot(entry.id), /повреждён/);
    await rejects(first.restoreSnapshot(entry.id, saved.revision), /повреждён/);
    equal((await first.getAll()).workouts, []);
    equal((await first.listSnapshots()).length, 1);
  },
  async 'restore rejects stale previews and preserves another tab’s changes'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const first = f.open();
      const saved = await first.replaceAll([b], (await first.getAll()).revision);
      const [entry] = await first.listSnapshots();
      await f.open().saveWorkout(a);
      await rejects(first.restoreSnapshot(entry.id, saved.revision), /отменён/);
      equal((await first.getAll()).workouts, [b, a]);
      equal((await first.listSnapshots()).length, 1);
    }
  },
  async 'retention evicts oldest snapshots by ID and actual UTF-8 bytes'() {
    const { name, first } = fixture();
    let revision = null;
    for (let i = 0; i < SNAPSHOT_LIMIT + 2; i++) {
      ({ revision } = await first.replaceAll([workout('exercise-' + i)], revision));
    }
    const list = await first.listSnapshots();
    equal(list.length, SNAPSHOT_LIMIT);
    equal(list.at(-1).id, 3);
    const archive = snapshotArchive({ name });
    const data = 'я'.repeat(SNAPSHOT_BYTES / 4 + 1);
    const large = await makeSnapshot('local', data, null, 'import');
    await archive.save(large);
    await archive.save(large);
    equal((await first.listSnapshots()).map(row => row.bytes), [SNAPSHOT_BYTES / 2 + 2]);
    await rejects(makeSnapshot('local', data + data, null, 'import'), /превышает/);
  },
  async 'missing migration flag selects the newer indexed diary even after deletion of all rows'() {
    const f = migrationFixture();
    const old = f.source();
    await f.migrate();
    const active = f.open();
    await active.deleteWorkout(a);
    f.storage.removeItem(MIGRATION_KEY);
    equal((await f.open().getAll()).workouts, [b]);
    equal(parseBackup(await (await f.open().getBackup()).blob.text()), [b]);
    await f.open().deleteWorkout(b);
    equal((await f.open().getAll()).workouts, []);
    equal((await f.migrate()).status, 'already-migrated');
    equal(f.source(), old);
    const blocked = createDiaryStore({ ...f.options, getFactory() { throw new Error('Denied'); } });
    await rejects(blocked.getAll(), /прочитать/);
    await rejects(blocked.replaceAll([], old), /прочитать/);
    equal(f.source(), old);
  },
  async 'v1 schema upgrade adds the snapshot store without touching the existing diary'() {
    const { name, first } = fixture();
    await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('workouts', { keyPath: 'id' }).add(a);
        request.result.createObjectStore('meta').put({ revision: 'old', order: [a.id] }, 'diary');
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    equal(await first.getAll(), { workouts: [a], revision: 'old' });
    await first.replaceAll([b], 'old');
    const [entry] = await first.listSnapshots();
    equal((await first.previewSnapshot(entry.id)).workouts, [a]);
  },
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
    const local = f.open();
    equal((await local.getAll()).workouts, parseBackup(original));
    equal((await indexedDB.databases()).some(info => info.name === f.name), false);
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
  async 'v3 stores individual workouts by ID, preserves order and returns previous data'() {
    const { name, first, open } = fixture();
    const empty = await first.getAll();
    equal(empty.workouts, []);
    const saved = await first.replaceAll([a, b], empty.revision);
    equal(await open().getAll(), { workouts: [a, b], revision: saved.revision });
    equal(await raw(name, (store, db) => {
      equal(db.version, 3);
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
      if (store.name === 'workouts') request.onsuccess = () => { inserted = true; store.transaction.abort(); };
      return request;
    }, () => rejects(first.replaceAll([b, workout('third')], before.revision), /прервана/));
    equal(inserted, true);
    equal(await open().getAll(), before);
  },
  async 'native request error after clear rolls back all changes'() {
    const { first, open } = fixture();
    await first.saveWorkout(a);
    const before = await first.getAll();
    await intercept('add', (store, add, item) => add(store.name === 'workouts' ? b : item), async () => {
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
      const upgrade = indexedDB.open(name, 4);
      upgrade.onerror = () => reject(upgrade.error);
      upgrade.onsuccess = () => { upgrade.result.close(); resolve(); };
    });
    const error = await rejects(first.getAll(), /прочитать/);
    equal(error.cause.name, 'VersionError');
    const write = await rejects(first.replaceAll([b], saved.revision), /./);
    equal(write.name, 'VersionError');
    equal(await raw(name, (store, db) => {
      equal(db.version, 4);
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
