import { createWorkoutStore, DiaryReadError, MIGRATION_KEY, parseStoredWorkouts, readWorkouts, STORAGE_KEY, workoutLocks } from './storage.js';
import { settleLocalTrash } from './workout-trash.js';
import { copyDiaryToEmptyDatabase, createIndexedDBWorkoutStore } from './indexeddb-store.js';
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
  let active, startedLocal = false;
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
