import { backupJSON, MAX_WORKOUTS, normalizeLegacyResultMode, validateWorkout } from './domain.js';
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
function transact(db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['workouts', 'meta'], mode);
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Транзакция прервана. Изменения не сохранены.'));
    const records = tx.objectStore('workouts');
    const meta = tx.objectStore('meta');
    const rows = records.getAll();
    const state = meta.get('diary');
    state.onsuccess = () => {
      try {
        result = action(rows.result, state.result, records, meta);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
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

function snapshot(rows, state) {
  try {
    if (rows.length > MAX_WORKOUTS || (state !== undefined && (typeof state?.revision !== 'string' || !state.revision))) {
      throw new Error('Некорректные данные дневника.');
    }
    const workouts = orderedRows(rows, state).map(row => {
      const workout = validateWorkout(row);
      for (const block of workout.blocks) block.exercises = block.exercises.map(normalizeLegacyResultMode);
      return workout;
    });
    return { workouts, revision: state?.revision ?? null };
  } catch (error) {
    // A damaged snapshot must never match the revision of a readable diary.
    // Recovery may only replace exactly the damaged data seen at preview.
    throw new DiaryReadError(error, JSON.stringify({ state, rows }));
  }
}

/** Same contract as createWorkoutStore. Opening a connection is lazy. */
export function createIndexedDBWorkoutStore({ name = 'nyrok.workouts', getFactory = () => globalThis.indexedDB } = {}) {
  let channel;
  const listeners = new Set();
  const channelName = `nyrok:diary:${name}`;

  async function run(mode, action) {
    const db = await openDatabase(getFactory(), name);
    try { return await transact(db, mode, action); }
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
        const revision = crypto.randomUUID();
        if (replacing) {
          records.clear();
          for (const workout of workouts) records.add(workout);
        } else if (change.after) {
          records.put(workouts.find(item => item.id === change.after.id));
        } else {
          records.delete(change.before.id);
        }
        meta.put({ revision, order: workouts.map(item => item.id) }, 'diary');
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
