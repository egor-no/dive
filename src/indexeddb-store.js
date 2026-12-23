import { backupJSON, MAX_WORKOUTS, normalizeLegacyResultMode, parseBackup, validateWorkout } from './domain.js';
import { applyWorkoutChange, backupBlob, DiaryReadError, prepareDiaryWrite } from './storage.js';

// Database schema version, independent of the JSON backup version.
const SCHEMA_VERSION = 1;

function openDatabase(factory, name) {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, SCHEMA_VERSION);
    let blocked = false;
    request.onupgradeneeded = event => {
      if (event.oldVersion === 0) {
        request.result.createObjectStore('workouts', { keyPath: 'id' });
        request.result.createObjectStore('meta');
      }
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Закройте другие вкладки с дневником и повторите попытку.'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

// Both stores share the transaction scope. Queue writes synchronously in the
// last read callback, while IndexedDB still considers the transaction active.
function transact(db, mode, action, verify) {
  return new Promise((resolve, reject) => {
    // Ask for durable commit before the migration can become authoritative.
    const tx = db.transaction(['workouts', 'meta'], mode, verify ? { durability: 'strict' } : undefined);
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Транзакция прервана. Изменения не сохранены.'));
    const records = tx.objectStore('workouts');
    const meta = tx.objectStore('meta');
    function read(callback) {
      const rows = records.getAll();
      const state = meta.get('diary');
      state.onsuccess = () => {
        try { callback(rows.result, state.result); }
        catch (error) { failure = error; tx.abort(); }
      };
    }
    read((rows, state) => {
      result = action(rows, state, records, meta);
      // A mismatch must abort the same transaction that inserted the records.
      if (verify) read(verify);
    });
  });
}

// getAll() returns primary-key order. Preserve the diary's original order,
// including on import, without adding fields to individual workouts.
function orderedRows(rows, state) {
  if (state === undefined && !rows.length) return [];
  const order = state?.order;
  if (!Array.isArray(order) || order.length !== rows.length || new Set(order).size !== rows.length) {
    throw new Error('Нарушен порядок записей дневника.');
  }
  const byId = new Map(rows.map(row => [row.id, row]));
  return order.map(id => {
    if (!byId.has(id)) throw new Error('Не найдена запись дневника.');
    return byId.get(id);
  });
}

// Validation constructs new objects. Keep additional JSON fields on migrated
// records, including nested block, exercise and result metadata.
function retainExtras(source, target) {
  if (!source || !target || typeof source !== 'object' || typeof target !== 'object') return;
  for (const [key, value] of Object.entries(source)) {
    if (Object.hasOwn(target, key)) retainExtras(value, target[key]);
    else Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  }
}

function readLegacyRow(row, version) {
  return parseBackup(JSON.stringify({ version, workouts: [row] }))[0];
}

function snapshot(rows, state) {
  try {
    if (rows.length > MAX_WORKOUTS || (state !== undefined && (typeof state?.revision !== 'string' || !state.revision))) {
      throw new Error('Некорректные данные дневника.');
    }
    const legacy = new Set(state?.legacyIds);
    const workouts = orderedRows(rows, state).map(row => {
      if (legacy.has(row.id)) return readLegacyRow(row, state.legacyVersion);
      const workout = validateWorkout(row);
      for (const block of workout.blocks) block.exercises = block.exercises.map(normalizeLegacyResultMode);
      if (state.migrationId) retainExtras(row, workout);
      return workout;
    });
    return { workouts, revision: state?.revision ?? null };
  } catch (error) {
    // A damaged snapshot must never match the revision of a readable diary.
    // Recovery may only replace exactly the damaged data seen at preview.
    throw new DiaryReadError(error, JSON.stringify({ state, rows }));
  }
}

const DEFAULT_NAME = 'nyrok.workouts';

// Called only while holding the source diary's exclusive lock. Raw records
// (including v1/v2) are copied verbatim. Validate both raw and application views.
export async function copyDiaryToEmptyDatabase({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB },
  source, expected, migrationId, checkSource, markPending) {
  const original = JSON.stringify(source.workouts);
  if (source.version >= 3) retainExtras(source.workouts, expected);
  backupBlob(expected);
  const expectedView = JSON.stringify(expected);
  const verify = (rows, state) => {
    checkSource();
    if (state?.migrationId !== migrationId || JSON.stringify(orderedRows(rows, state)) !== original ||
        JSON.stringify(snapshot(rows, state).workouts) !== expectedView) {
      throw new Error('Содержимое IndexedDB не совпадает с исходным дневником. Перенос не подтверждён.');
    }
  };
  const db = await openDatabase(getFactory(), name);
  try {
    await transact(db, 'readwrite', (rows, state, records, meta) => {
      checkSource();
      if (state?.migrationId === migrationId) return; // Interrupted after commit. Verify only.
      if (state !== undefined || rows.length) throw new Error('В IndexedDB уже есть дневник. Перезапись запрещена.');
      const order = source.workouts.map(item => item.id);
      const next = { revision: crypto.randomUUID(), order, migrationId };
      if (source.version < 3) {
        next.legacyVersion = source.version;
        next.legacyIds = order;
      }
      for (const workout of source.workouts) records.add(workout);
      meta.add(next, 'diary');
    }, (rows, state) => {
      verify(rows, state);
      markPending();
    });
    // Re-read committed data before switching the active backend.
    await transact(db, 'readonly', verify);
  } finally { db.close(); }
}

/** Same contract as createWorkoutStore. Opening a connection is lazy. */
export function createIndexedDBWorkoutStore({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB, migrationId } = {}) {
  let channel;
  const listeners = new Set();
  const channelName = `nyrok:diary:${name}`;

  async function run(mode, action) {
    const db = await openDatabase(getFactory(), name);
    try {
      return await transact(db, mode, (rows, state, records, meta) => {
        if (migrationId && state?.migrationId !== migrationId) {
          throw new DiaryReadError(new Error('Не найдена перенесённая база дневника.'));
        }
        return action(rows, state, records, meta);
      });
    }
    finally { db.close(); }
  }

  async function getAll() {
    try { return await run('readonly', snapshot); }
    catch (error) {
      if (error instanceof DiaryReadError) throw error;
      throw new DiaryReadError(error);
    }
  }

  function announce() {
    // Notification is best-effort. A messaging error cannot undo a committed write.
    let sender;
    try {
      sender = channel ?? new BroadcastChannel(channelName);
      sender.postMessage('changed');
    } catch { /* Transaction checks still protect other tabs. */ }
    finally { if (!channel) sender?.close(); }
  }

  async function commit(change) {
    let saved;
    try {
      saved = await run('readwrite', (rows, state, records, meta) => {
        const replacing = change.type === 'import';
        let current;
        try { current = snapshot(rows, state); }
        catch (error) {
          if (!replacing || !(error instanceof DiaryReadError)) throw error;
          current = error;
        }
        if (replacing && current.revision !== change.expectedRevision) {
          throw new Error('Дневник изменился в другой вкладке. Импорт отменён. Проверьте дневник и выберите файл заново.');
        }
        const next = replacing ? change.workouts : applyWorkoutChange(current.workouts, change);
        const { workouts } = prepareDiaryWrite(next);
        if (state?.migrationId) {
          retainExtras(next, workouts);
          backupBlob(workouts);
        }
        const revision = crypto.randomUUID();
        if (replacing) {
          records.clear();
          for (const workout of workouts) records.add(workout);
        } else if (change.after) {
          records.put(workouts.find(item => item.id === change.after.id));
        } else {
          records.delete(change.before.id);
        }
        const updated = { revision, order: workouts.map(item => item.id) };
        if (state?.migrationId) updated.migrationId = state.migrationId;
        if (!replacing && state?.legacyIds) {
          updated.legacyVersion = state.legacyVersion;
          updated.legacyIds = state.legacyIds.filter(id => id !== change.before?.id);
        }
        meta.put(updated, 'diary');
        return { workouts, revision, previous: replacing ? undefined : current.workouts };
      });
    } catch (error) {
      if (error.name === 'QuotaExceededError') {
        throw new Error('В хранилище браузера недостаточно места. Изменения не сохранены.', { cause: error });
      }
      if (error.name === 'SecurityError' || error.name === 'NotAllowedError') {
        throw new Error('Браузер запретил запись дневника. Изменения не сохранены.', { cause: error });
      }
      throw error;
    }
    announce();
    return saved;
  }

  return {
    readOnlyMessage: '',
    getAll,
    async saveWorkout(after, before = null) {
      if (!after?.id || (before && before.id !== after.id)) throw new Error('Некорректный идентификатор тренировки.');
      return commit(structuredClone({ before, after }));
    },
    async deleteWorkout(before) {
      if (!before?.id) throw new Error('Для удаления нужна исходная тренировка.');
      return commit({ before: structuredClone(before) });
    },
    async replaceAll(workouts, expectedRevision) {
      if (expectedRevision === undefined) throw new Error('Нет доступа к дневнику. Проверьте разрешения браузера и откройте приложение заново.');
      return commit({ type: 'import', workouts: structuredClone(workouts), expectedRevision });
    },
    async getBackup() {
      const current = await getAll();
      return { ...current, blob: backupBlob(current.workouts) };
    },
    async getRecoveryBackup() {
      try {
        return await run('readonly', (rows, state) => {
          let source;
          try { source = orderedRows(rows, state); }
          catch { source = rows; } // A broken index must not hide surviving records.
          if (state?.legacyIds?.length) {
            // A mixed store cannot label v1/v2 rows as v4 in a recovery file.
            const legacy = new Set(state.legacyIds);
            source = source.map(row => {
              if (!legacy.has(row.id)) return row;
              try { return readLegacyRow(row, state.legacyVersion); }
              catch { return row; } // Keep even unreadable source records for manual recovery.
            });
          }
          return new Blob([backupJSON(source)], { type: 'application/json;charset=utf-8' });
        });
      } catch { return null; }
    },
    subscribe(listener) {
      if (!channel) {
        try { channel = new BroadcastChannel(channelName); }
        catch { return () => {}; }
        channel.onmessage = () => listeners.forEach(notify => notify());
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) { channel?.close(); channel = undefined; }
      };
    },
  };
}
