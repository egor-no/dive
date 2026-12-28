import { backupJSON, normalizeLegacyResultMode, parseBackup, validateStoredWorkout } from './domain.js';
import { applyWorkoutChange, backupBlob, DiaryReadError, limitStatus, measureDiary, validateDiary } from './storage.js';
import { byteLength, checkDiaryLimits, diaryState, exceedsLimits } from './storage-limits.js';
import { diaryUsage, measureRows, updateTotals } from './diary-usage.js';
import { DEFAULT_NAME, SCHEMA_VERSION, openDatabase, appendSnapshot, makeSnapshot, snapshotArchive } from './diary-snapshots.js';
import { addChecked, manageTrash, restoreInto, trashEntry } from './workout-trash.js';

const recoveryStores = ['workouts', 'meta', 'snapshots', 'trash', 'drafts'];
const changedTarget = 'Состояние базы изменилось. Откройте предварительный просмотр заново.';

function checkRecoverySchema(db) {
  if (db.version !== SCHEMA_VERSION || db.objectStoreNames.length !== recoveryStores.length ||
      !recoveryStores.every(name => db.objectStoreNames.contains(name))) {
    throw new Error('Не удалось подтвердить структуру базы. Восстановление заблокировано.');
  }
}

// Check every store in the same transaction as the inserts, including unknown
// metadata keys. Never clear, overwrite or prune anything during recovery.
function checkEmpty(tx) {
  const keys = { workouts: 'id', meta: null, snapshots: 'id', trash: 'trashId', drafts: 'id' };
  if (recoveryStores.some(name => {
    const store = tx.objectStore(name);
    return store.keyPath !== keys[name] || store.autoIncrement !== (name === 'snapshots') ||
      store.indexNames.length !== (name === 'trash' ? 1 : 0) ||
      (name === 'trash' && (!store.indexNames.contains('pending') || store.index('pending').keyPath !== 'pending'));
  })) {
    throw new Error('Не удалось подтвердить структуру базы. Восстановление заблокировано.');
  }
  const counts = recoveryStores.map(name => tx.objectStore(name).count());
  return () => {
    if (counts.some(request => request.result !== 0)) {
      throw new Error('В базе уже есть данные. Восстановление без перезаписи невозможно.');
    }
  };
}

export async function recoveryTarget({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB }) {
  const factory = getFactory();
  const listed = factory.databases && (await factory.databases()).some(info => info.name === name);
  const db = await openDatabase(factory, name, true);
  if (!db) {
    if (listed) throw new Error(changedTarget);
    return 'missing';
  }
  try {
    if (listed === false) throw new Error(changedTarget);
    checkRecoverySchema(db);
    await new Promise((resolve, reject) => {
      const tx = db.transaction(recoveryStores, 'readonly');
      const verify = checkEmpty(tx);
      tx.onabort = () => reject(tx.error ?? new Error('Проверка базы прервана. Восстановление заблокировано.'));
      tx.oncomplete = () => {
        try { verify(); resolve(); } catch (error) { reject(error); }
      };
    });
    return 'empty';
  } finally { db.close(); }
}

// Both stores share the transaction scope. Queue writes synchronously in the
// last read callback, while IndexedDB still considers the transaction active.
function transact(db, mode, action, verify, auxiliary, trashId, point) {
  return new Promise((resolve, reject) => {
    // Ask for durable commit before the migration can become authoritative.
    const recovering = auxiliary === 'recovery';
    const stores = recovering ? recoveryStores : ['workouts', 'meta'];
    if (auxiliary && !recovering) stores.push(auxiliary);
    const tx = db.transaction(stores, mode, verify || auxiliary ? { durability: 'strict' } : undefined);
    const verifyEmpty = recovering && checkEmpty(tx);
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Транзакция прервана. Изменения не сохранены.'));
    const records = tx.objectStore('workouts');
    const meta = tx.objectStore('meta');
    const selected = trashId ? tx.objectStore('trash').get(trashId) : null;
    function read(callback) {
      const rows = records.getAll();
      const state = meta.get('diary');
      state.onsuccess = () => {
        try { callback(rows.result, state.result); }
        catch (error) { failure = error; tx.abort(); }
      };
    }
    function finish(rows, state, cached, row) {
      if (recovering) verifyEmpty();
      result = action(rows, state, records, meta, selected?.result, cached, row);
      // A mismatch must abort the same transaction that inserted the records.
      if (verify) read(verify);
    }
    if (!point) return read(finish);

    // All checks, including a fallback read, belong to this same transaction.
    const header = meta.get('diary');
    const sizes = meta.get('usage');
    const count = records.count();
    count.onsuccess = () => {
      try {
        const { cache, id } = point;
        const state = header.result;
        const key = id ?? selected?.result?.workoutId;
        if (!key || !state || count.result !== cache.totals.count ||
            JSON.stringify(state) !== JSON.stringify(cache.state) ||
            (sizes.result !== undefined && JSON.stringify(sizes.result) !== JSON.stringify(cache.totals))) {
          return read(finish);
        }
        const target = records.get(key);
        target.onsuccess = () => {
          try {
            const row = target.result;
            const expected = cache.workouts[state.order.indexOf(key)];
            if (Boolean(row) !== Boolean(expected)) return read(finish);
            if (row) {
              let actual;
              try { actual = readRow(row, state, state.legacyIds?.includes(key)); }
              catch { return read(finish); }
              if (JSON.stringify(actual) !== JSON.stringify(expected)) return read(finish);
            }
            finish(null, state, cache, row);
          } catch (error) { failure = error; tx.abort(); }
        };
      } catch (error) { failure = error; tx.abort(); }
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

function readLegacyRow(row, version) {
  return parseBackup(JSON.stringify({ version, workouts: [row] }), undefined, { existing: true })[0];
}

function readRow(row, state, legacy) {
  if (legacy) return readLegacyRow(row, state.legacyVersion);
  const workout = validateStoredWorkout(row);
  for (const block of workout.blocks) block.exercises = block.exercises.map(normalizeLegacyResultMode);
  return workout;
}

function snapshot(rows, state) {
  let code = 'metadata';
  try {
    if (state !== undefined && (typeof state?.revision !== 'string' || !state.revision)) {
      throw new Error('Некорректные данные дневника.');
    }
    const legacy = new Set(state?.legacyIds);
    const ordered = orderedRows(rows, state);
    code = 'read';
    const workouts = ordered.map(row => readRow(row, state, legacy.has(row.id)));
    return { workouts, revision: state?.revision ?? null };
  } catch (error) {
    // A damaged snapshot must never match the revision of a readable diary.
    // Recovery may only replace exactly the damaged data seen at preview.
    throw new DiaryReadError(error, JSON.stringify({ state, rows }), code);
  }
}

function checkedSnapshot(rows, state, migrationId, storedBytes) {
  const { workouts } = snapshot(rows, state);
  const restored = diaryState(workouts, migrationId ?? state?.migrationId ?? null);
  if (state?.legacyIds) Object.assign(restored, { legacyVersion: state.legacyVersion, legacyIds: state.legacyIds });
  const totals = measureRows(workouts, rows, restored.revision, undefined, storedBytes);
  checkDiaryLimits(diaryUsage(totals, restored));
  return { workouts, state, totals };
}

function decodeSnapshot(entry, migrationId) {
  let state, rows;
  if (entry.source === 'local') {
    const source = JSON.parse(entry.data);
    if (![1, 2, 3, 4].includes(source.version)) throw new Error('Неподдерживаемый формат снимка.');
    rows = source.workouts;
    state = diaryState(rows, migrationId ?? null, source.version);
  } else {
    ({ state, rows } = JSON.parse(entry.data));
  }
  const checked = checkedSnapshot(rows, state, migrationId);
  if (checked.workouts.length !== entry.count) throw new Error('Количество записей в снимке не совпадает.');
  return { ...checked, rows: orderedRows(rows, state) };
}

// Returned lists are detached. Their immutable records can be shared with
// the verified adapter view without trusting subsequent edits by a caller.
function immutable(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) immutable(child);
  return Object.freeze(value);
}

// Called only while holding the source diary's exclusive lock. Raw records
// (including v1/v2) are copied verbatim. Validate both raw and application views.
export async function copyDiaryToEmptyDatabase({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB },
  source, expected, migrationId, checkSource, markPending, recovery = null) {
  const original = JSON.stringify(source.workouts);
  checkDiaryLimits(measureDiary(expected, source.workouts, diaryState(source.workouts, migrationId, source.version)));
  const expectedView = JSON.stringify(expected);
  let writtenState;
  const verify = (rows, state) => {
    checkSource();
    if (state?.migrationId !== migrationId || (writtenState && JSON.stringify(state) !== writtenState) ||
        JSON.stringify(orderedRows(rows, state)) !== original ||
        JSON.stringify(snapshot(rows, state).workouts) !== expectedView) {
      throw new Error(recovery ? 'Содержимое базы не совпадает с копией. Восстановление не подтверждено. Проверьте дневник после повторного открытия.' :
        'Содержимое IndexedDB не совпадает с исходным дневником. Перенос не подтверждён.');
    }
  };
  const db = await openDatabase(getFactory(), name, recovery === 'empty', { createOnly: recovery === 'missing' });
  if (!db) throw new Error(changedTarget);
  try {
    if (recovery) checkRecoverySchema(db);
    await transact(db, 'readwrite', (rows, state, records, meta) => {
      checkSource();
      if (!recovery && state?.migrationId === migrationId) return; // Interrupted after commit. Verify only.
      if (state !== undefined || rows.length) throw new Error('В IndexedDB уже есть дневник. Перезапись запрещена.');
      const order = source.workouts.map(item => item.id);
      const next = { revision: crypto.randomUUID(), order, migrationId };
      if (source.version < 3) {
        next.legacyVersion = source.version;
        next.legacyIds = order;
      }
      if (recovery) writtenState = JSON.stringify(next);
      for (const workout of source.workouts) records.add(workout);
      meta.add(next, 'diary');
    }, (rows, state) => {
      verify(rows, state);
      markPending?.();
    }, recovery ? 'recovery' : undefined);
    // Re-read committed data before switching the active backend.
    await transact(db, 'readonly', verify);
  } finally { db.close(); }
}

/** Same contract as createWorkoutStore. Opening a connection is lazy. */
export function createIndexedDBWorkoutStore({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB, migrationId } = {}) {
  let channel;
  const listeners = new Set();
  const channelName = `nyrok:diary:${name}`;
  const archive = snapshotArchive({ open });
  let cache;

  async function open(readOnly = false) {
    if (!migrationId) return openDatabase(getFactory(), name);
    let db;
    try {
      const factory = getFactory();
      if (!factory.databases || (await factory.databases()).some(info => info.name === name)) {
        // A diagnostic read must not even upgrade an older, damaged schema.
        db = await openDatabase(factory, name, readOnly, { existingOnly: true });
      }
    } catch (error) {
      throw new DiaryReadError(error, undefined, 'unavailable');
    }
    if (!db) throw new DiaryReadError(null, undefined, 'missing');
    if (!db.objectStoreNames.contains('meta') || !db.objectStoreNames.contains('workouts')) {
      db.close();
      throw new DiaryReadError(null, undefined, 'metadata');
    }
    return db;
  }

  function publish({ state, totals, workouts, ...result }) {
    cache = state && { state, totals, workouts: workouts.map(immutable) };
    return { workouts, ...result };
  }

  async function run(mode, action, auxiliary, verify, trashId, point) {
    const db = await open(mode === 'readonly');
    try {
      return await transact(db, mode, (rows, state, records, meta, selected, cached, row) => {
        if (migrationId && (typeof state?.migrationId !== 'string' || !state.migrationId)) {
          throw new DiaryReadError(null, undefined, 'metadata');
        }
        if (migrationId && state.migrationId !== migrationId) throw new DiaryReadError(null, undefined, 'mismatch');
        return action(rows, state, records, meta, selected, cached, row);
      }, verify, auxiliary, trashId, point);
    }
    finally { db.close(); }
  }

  async function load(exporting = false) {
    let current;
    try {
      current = await run('readonly', (rows, state) => ({ ...snapshot(rows, state), rows, state }));
    }
    catch (error) {
      cache = undefined;
      if (error instanceof DiaryReadError) throw error;
      throw new DiaryReadError(error);
    }
    const { workouts, rows, state, revision } = current;
    const blob = exporting ? backupBlob(workouts) : undefined;
    const totals = measureRows(workouts, rows, revision, blob);
    const usage = diaryUsage(totals, state ?? diaryState([], null));
    return publish({ workouts, revision, state, totals, ...limitStatus(usage), ...(blob && { blob }) });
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
    const replacing = change.type === 'import';
    const restoring = change.type === 'restore';
    const deleting = !replacing && !restoring && !change.after;
    try {
      let protection;
      if (replacing) {
        const original = await run('readonly', (rows, state) => {
          // Validate the exact source once. The writing transaction compares
          // the entire protected image, including raw legacy fields, again.
          try {
            const data = JSON.stringify({ state, rows });
            const storedBytes = byteLength(data) - byteLength(JSON.stringify({ state, rows: [] })) + 2;
            const checked = checkedSnapshot(rows, state, migrationId, storedBytes);
            return { data, count: checked.workouts.length, revision: state?.revision ?? null };
          } catch (error) {
            if (!(error instanceof DiaryReadError)) throw error;
            return { data: error.revision, count: null, revision: error.revision };
          }
        });
        if (original.revision !== change.expectedRevision) throw new Error('Дневник изменился в другой вкладке. Импорт отменён. Проверьте дневник и выберите файл заново.');
        protection = await makeSnapshot('indexeddb', original.data, original.count, change.selected ? 'restore' : 'import');
      }
      const id = change.before?.id ?? change.after?.id;
      const point = !replacing && cache && { cache, id };
      saved = await run('readwrite', (rows, state, records, meta, selected, cached, target) => {
        if (replacing && protection.data !== JSON.stringify({ state, rows })) {
          throw new Error('Дневник изменился в другой вкладке. Импорт отменён. Проверьте дневник и выберите файл заново.');
        }
        const current = replacing ? null : cached ?? snapshot(rows, state);
        const oldRow = change.before && (cached ? target : rows.find(row => row.id === id));
        if (change.after && !change.before) change.after = validateStoredWorkout(change.after);
        const workouts = replacing ? (change.original?.workouts ?? validateDiary(change.workouts))
          : restoring ? restoreInto(current.workouts, selected)
          : applyWorkoutChange(current.workouts, change);
        const reducing = deleting || Boolean(change.before);
        const revision = crypto.randomUUID();
        const after = restoring ? workouts.find(row => row.id === selected.workoutId)
          : change.after && workouts.find(row => row.id === id);
        const newRow = restoring ? selected.workout : after;
        if (replacing) {
          appendSnapshot(records.transaction, protection, change.selected);
          records.clear();
          for (const workout of change.original?.rows ?? workouts) records.add(workout);
        } else if (restoring) {
          // add() also enforces uniqueness at the database level.
          addChecked(records, selected.workout, selected.workoutId);
          records.transaction.objectStore('trash').delete(selected.trashId);
        } else if (change.after) {
          records.put(after);
        } else {
          const version = state.legacyIds?.includes(id) ? state.legacyVersion : 4;
          const entry = trashEntry(oldRow, state.order.indexOf(id), version);
          addChecked(records.transaction.objectStore('trash'), entry, entry.trashId);
          records.delete(change.before.id);
        }
        const updated = { revision, order: workouts.map(item => item.id) };
        if (state?.migrationId) updated.migrationId = state.migrationId;
        if (change.original?.state?.legacyIds) {
          updated.legacyVersion = change.original.state.legacyVersion;
          updated.legacyIds = change.original.state.legacyIds;
        }
        if (!replacing && state?.legacyIds) {
          updated.legacyVersion = state.legacyVersion;
          updated.legacyIds = state.legacyIds.filter(id => id !== change.before?.id);
        }
        if (restoring && selected.version < 3) {
          if (updated.legacyIds?.length && updated.legacyVersion !== selected.version) {
            throw new Error('Не удалось совместить версии старых записей. Тренировка осталась в корзине.');
          }
          updated.legacyVersion = selected.version;
          updated.legacyIds = [...(updated.legacyIds ?? []), selected.workoutId];
        }
        let totals, previous;
        if (replacing) {
          totals = change.original ? { ...change.original.totals, revision } : measureRows(workouts, workouts, revision);
        } else {
          previous = cached?.totals ?? measureRows(current.workouts, rows, current.revision);
          totals = updateTotals(previous, updated, oldRow, change.before, newRow, after);
        }
        const usage = diaryUsage(totals, updated);
        checkDiaryLimits(usage, reducing && exceedsLimits(usage) ? diaryUsage(previous, state) : null);
        meta.put(updated, 'diary');
        meta.put(totals, 'usage');
        return { state: updated, totals, workouts, revision, previous: current?.workouts.slice(), ...limitStatus(usage) };
      }, replacing ? 'snapshots' : (deleting || restoring) ? 'trash' : null, change.original && ((rows, state) => {
        if (JSON.stringify(orderedRows(rows, state)) !== JSON.stringify(change.original.rows) ||
            JSON.stringify(snapshot(rows, state).workouts) !== JSON.stringify(change.workouts)) {
          throw new Error('Восстановленные записи не совпадают со снимком. Дневник не изменён.');
        }
      }), change.trashId, point);
    } catch (error) {
      cache = undefined;
      if (error.name === 'QuotaExceededError') {
        throw new Error('В хранилище браузера недостаточно места. Изменения не сохранены.', { cause: error });
      }
      if (error.name === 'SecurityError' || error.name === 'NotAllowedError') {
        throw new Error('Браузер запретил запись дневника. Изменения не сохранены.', { cause: error });
      }
      throw error;
    }
    announce();
    return publish(saved);
  }

  return {
    readOnlyMessage: '',
    getAll: () => load(),
    async afterRecovery() {
      const saved = await load();
      announce();
      return saved;
    },
    async saveWorkout(after, before = null) {
      if (!after?.id || (before && before.id !== after.id)) throw new Error('Некорректный идентификатор тренировки.');
      return commit(structuredClone({ before, after }));
    },
    async deleteWorkout(before) {
      if (!before?.id) throw new Error('Для удаления нужна исходная тренировка.');
      return commit({ before: structuredClone(before) });
    },
    listTrash: () => manageTrash({ open }, 'list'),
    pruneTrash: () => manageTrash({ open }, 'prune'),
    purgeWorkout: trashId => manageTrash({ open }, 'purge', [trashId]),
    clearTrash: ids => manageTrash({ open }, 'clear', [...ids]),
    async restoreWorkout(trashId) {
      if (!trashId) throw new Error('Выберите запись в корзине.');
      return commit({ type: 'restore', trashId });
    },
    async replaceAll(workouts, expectedRevision) {
      if (expectedRevision === undefined) throw new Error('Нет доступа к дневнику. Проверьте разрешения браузера и откройте приложение заново.');
      return commit({ type: 'import', workouts: structuredClone(workouts), expectedRevision });
    },
    listSnapshots: archive.listSnapshots,
    async previewSnapshot(id) {
      const entry = await archive.read(id);
      return { workouts: decodeSnapshot(entry, migrationId).workouts, checksum: entry.checksum };
    },
    async restoreSnapshot(id, expectedRevision, checksum) {
      const selected = await archive.read(id);
      if (checksum !== undefined && checksum !== selected.checksum) throw new Error('Снимок изменился.');
      const original = decodeSnapshot(selected, migrationId);
      return commit({ type: 'import', selected, original, workouts: original.workouts, expectedRevision });
    },
    async getSnapshotSource(id) {
      return new Blob([(await archive.read(id)).data], { type: 'application/json;charset=utf-8' });
    },
    getBackup: () => load(true),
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
            // A v4 conversion may discard original v1/v2 metadata. If the
            // converted file cannot be imported, keep the exact snapshot instead.
            try { return backupBlob(source); }
            catch {
              return new Blob([JSON.stringify({ state, rows })], { type: 'application/json;charset=utf-8' });
            }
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
