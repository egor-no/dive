import { createWorkoutStore, MIGRATION_KEY, parseStoredWorkouts, STORAGE_KEY, workoutLocks } from './storage.js';
import { copyDiaryToEmptyDatabase, createIndexedDBWorkoutStore } from './indexeddb-store.js';

const browserStorage = () => globalThis.localStorage;

function marker(storage) {
  const value = storage.getItem(MIGRATION_KEY);
  if (value === null) return null;
  const match = /^(pending|active):([0-9a-f-]{36})$/.exec(value);
  if (!match) throw new Error('Повреждена отметка переноса дневника. Исходные данные не изменены.');
  return { phase: match[1], id: match[2] };
}

// Startup selects an already activated database only. No migration, probe or
// database creation is attempted on first launch with a local diary.
export function createDiaryStore(options = {}) {
  let current;
  try { current = marker((options.getStorage ?? browserStorage)()); }
  catch { /* The guarded local adapter reports a read error for an inaccessible or invalid marker. */ }
  if (current?.phase === 'active') {
    return createIndexedDBWorkoutStore({ ...options, migrationId: current.id });
  }
  return createWorkoutStore(options);
}

// Explicit entry point only. The original diary key is never written or removed.
export async function migrateToIndexedDB(options = {}) {
  const locks = (options.getLocks ?? workoutLocks)();
  if (!locks?.request) throw new Error('Для безопасного переноса дневника необходимы Web Locks.');
  return locks.request(STORAGE_KEY, { mode: 'exclusive' }, async () => {
    const storage = (options.getStorage ?? browserStorage)();
    const current = marker(storage);
    if (current?.phase === 'active') {
      // Even an empty, edited or unavailable database supersedes the old copy.
      const store = createIndexedDBWorkoutStore({ ...options, migrationId: current.id });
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
