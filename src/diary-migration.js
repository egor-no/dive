import { backupBlob, createWorkoutStore, DiaryReadError, measureDiary, MIGRATION_KEY, parseStoredWorkouts, readWorkouts, STORAGE_KEY, workoutLocks } from './storage.js';
import { historicalWorkouts, parseBackup } from './domain.js';
import { checkDiaryLimits, diaryState } from './storage-limits.js';
import { settleLocalTrash } from './workout-trash.js';
import { copyDiaryToEmptyDatabase, createIndexedDBWorkoutStore, recoveryTarget } from './indexeddb-store.js';
import { existingMigration } from './diary-snapshots.js';

const browserStorage = () => globalThis.localStorage;

function marker(storage) {
  const value = storage.getItem(MIGRATION_KEY);
  if (value === null) return null;
  const match = /^(pending|active):([0-9a-f-]{36})$/.exec(value);
  if (!match) throw new Error('Повреждена отметка переноса дневника. Исходные данные не изменены.');
  return { phase: match[1], id: match[2] };
}

// A missing local marker does not prove that localStorage is authoritative.
// Probe without creating a database. Never switch an active session back.
export function createDiaryStore(options = {}) {
  const local = createWorkoutStore(options);
  let active, activeId, startedLocal = false;
  const subscribers = new Map();
  async function select() {
    if (active) return active;
    try {
      const current = marker((options.getStorage ?? browserStorage)());
      if (startedLocal && current) return local; // The old tab's guard requires a fresh start.
      if (current?.phase === 'pending') throw new Error('Перенос не завершён.');
      const migrationId = current?.id ?? await existingMigration(options);
      if (!migrationId) {
        startedLocal = true;
        return active ?? local;
      }
      if (!active) {
        activeId = migrationId;
        active = createIndexedDBWorkoutStore({ ...options, migrationId });
        for (const [listener, unsubscribe] of subscribers) {
          unsubscribe();
          subscribers.set(listener, active.subscribe(listener));
        }
      }
      return active;
    } catch (error) { throw new DiaryReadError(error); }
  }
  const store = {
    get readOnlyMessage() { return (active ?? local).readOnlyMessage; },
    subscribe(listener) {
      subscribers.set(listener, (active ?? local).subscribe(listener));
      return () => { subscribers.get(listener)?.(); subscribers.delete(listener); };
    },
    get migrated() { return Boolean(active); },
    // Reading the old source never switches the active backend.
    getPreMigrationSource() {
      if (!active) return null;
      try { return (options.getStorage ?? browserStorage)().getItem(STORAGE_KEY); }
      catch { return null; }
    },
    async previewRecovery(fileText, { historical = false } = {}) {
      await select();
      const locks = (options.getLocks ?? workoutLocks)();
      if (!locks?.request) throw new Error('Для безопасного восстановления необходимы Web Locks.');
      const storage = (options.getStorage ?? browserStorage)();
      const id = activeId;
      const original = storage.getItem(STORAGE_KEY);
      const localCopy = fileText === undefined;
      const text = localCopy ? original : fileText;
      const checkSource = () => {
        if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) ||
            storage.getItem(MIGRATION_KEY) !== 'active:' + id || storage.getItem(STORAGE_KEY) !== original) {
          throw new Error('Отметка переноса или исходный дневник изменились. Откройте дневник заново.');
        }
      };
      checkSource();
      if (text === null) throw new Error('Копия до переноса недоступна.');
      // Only the separate file recovery flow can use the bounded historical
      // reader. Recheck the immutable source under the lock on confirmation.
      const read = historical && !localCopy ? historicalWorkouts : parseBackup;
      const workouts = read(text);
      if (!workouts.length) throw new Error('В этой копии нет тренировок для восстановления.');
      const source = JSON.parse(text);
      checkDiaryLimits(measureDiary(workouts, source.workouts, diaryState(source.workouts, id, source.version)));
      if (read === parseBackup) backupBlob(workouts);
      const target = await recoveryTarget(options);
      let used = false;
      return {
        workouts, localCopy, target,
        async confirm() {
          if (used) throw new Error('Откройте предварительный просмотр заново.');
          used = true;
          return locks.request(STORAGE_KEY, { mode: 'exclusive' }, async () => {
            checkSource();
            if (await recoveryTarget(options) !== target) throw new Error('Состояние базы изменилось. Проверьте дневник заново.');
            checkSource();
            // The existing active marker is already the intended final value.
            // Commit its ID with the rows. No cross-storage switch or gap on restart.
            await copyDiaryToEmptyDatabase(options, source, read(text), id, checkSource, null, target);
            checkSource();
            return active.afterRecovery();
          });
        },
      };
    },
    async getRecoveryBackup() {
      try { return await (await select()).getRecoveryBackup(); }
      catch { return null; }
    },
  };
  for (const method of ['getAll', 'getBackup', 'saveWorkout', 'deleteWorkout', 'replaceAll',
    'listTrash', 'pruneTrash', 'restoreWorkout', 'purgeWorkout', 'clearTrash',
    'listSnapshots', 'previewSnapshot', 'restoreSnapshot', 'getSnapshotSource']) {
    store[method] = async (...args) => (await select())[method](...args);
  }
  return store;
}

// Explicit entry point only. The original diary key is never written or removed.
export async function migrateToIndexedDB(options = {}) {
  const locks = (options.getLocks ?? workoutLocks)();
  if (!locks?.request) throw new Error('Для безопасного переноса дневника необходимы Web Locks.');
  return locks.request(STORAGE_KEY, { mode: 'exclusive' }, async () => {
    const storage = (options.getStorage ?? browserStorage)();
    const current = marker(storage);
    const existing = current?.phase === 'active' ? current.id : !current &&
      await existingMigration(options, db => settleLocalTrash(db, () => readWorkouts(storage)));
    if (existing) {
      // Even an empty, edited or unavailable database supersedes the old copy.
      const store = createIndexedDBWorkoutStore({ ...options, migrationId: existing });
      const { workouts } = await store.getAll();
      return { status: 'already-migrated', count: workouts.length };
    }
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) {
      if (current) throw new Error('Исходный дневник недоступен. Перенос не подтверждён.');
      return { status: 'no-source', count: 0 };
    }
    const expected = parseStoredWorkouts(raw);
    const id = current?.id ?? crypto.randomUUID();
    const pending = 'pending:' + id;
    let expectedMarker = current ? pending : null;
    const checkSource = () => {
      if (storage.getItem(STORAGE_KEY) !== raw || storage.getItem(MIGRATION_KEY) !== expectedMarker) {
        throw new Error('Дневник изменился в другой вкладке. Перенос не подтверждён.');
      }
    };
    // No atomic transaction spans both APIs. Fence old writers before commit.
    // A crash on either side of commit leaves a resumable, never active, marker.
    const markPending = () => {
      if (expectedMarker === null) {
        storage.setItem(MIGRATION_KEY, pending);
        expectedMarker = pending;
      }
    };
    await copyDiaryToEmptyDatabase(options, JSON.parse(raw), expected, id, checkSource, markPending);
    checkSource();
    storage.setItem(MIGRATION_KEY, 'active:' + id);
    return { status: 'migrated', count: expected.length };
  });
}
