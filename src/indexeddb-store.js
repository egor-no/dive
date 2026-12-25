import { backupJSON, normalizeLegacyResultMode, parseBackup, validateStoredWorkout } from './domain.js';
import { applyWorkoutChange, backupBlob, DiaryReadError, limitStatus, measureDiary, validateDiary } from './storage.js';
import { checkDiaryLimits, diaryState, exceedsLimits } from './storage-limits.js';
import { DEFAULT_NAME, openDatabase, appendSnapshot, makeSnapshot, snapshotArchive } from './diary-snapshots.js';
import { addChecked, manageTrash, restoreInto, trashEntry } from './workout-trash.js';

// Both stores share the transaction scope. Queue writes synchronously in the
// last read callback, while IndexedDB still considers the transaction active.
function transact(db, mode, action, verify, auxiliary, trashId) {
  return new Promise((resolve, reject) => {
    // Ask for durable commit before the migration can become authoritative.
    const stores = ['workouts', 'meta'];
    if (auxiliary) stores.push(auxiliary);
    const tx = db.transaction(stores, mode, verify || auxiliary ? { durability: 'strict' } : undefined);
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
    read((rows, state) => {
      result = action(rows, state, records, meta, selected?.result);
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

function readLegacyRow(row, version) {
  return parseBackup(JSON.stringify({ version, workouts: [row] }), undefined, { existing: true })[0];
}

function snapshot(rows, state) {
  try {
    if (state !== undefined && (typeof state?.revision !== 'string' || !state.revision)) {
      throw new Error('Некорректные данные дневника.');
    }
    const legacy = new Set(state?.legacyIds);
    const workouts = orderedRows(rows, state).map(row => {
      if (legacy.has(row.id)) return readLegacyRow(row, state.legacyVersion);
      const workout = validateStoredWorkout(row);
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

function decodeSnapshot(entry, migrationId) {
  let state, rows;
  if (entry.source === 'local') {
    const source = JSON.parse(entry.data);
    parseBackup(entry.data);
    rows = source.workouts;
    state = diaryState(rows, migrationId ?? null, source.version);
  } else {
    ({ state, rows } = JSON.parse(entry.data));
  }
  const { workouts } = snapshot(rows, state);
  if (workouts.length !== entry.count) throw new Error('Количество записей в снимке не совпадает.');
  const restored = diaryState(workouts, migrationId ?? state?.migrationId ?? null);
  if (state?.legacyIds) Object.assign(restored, { legacyVersion: state.legacyVersion, legacyIds: state.legacyIds });
  checkDiaryLimits(measureDiary(workouts, rows, restored));
  return { workouts, rows: orderedRows(rows, state), state };
}

// Called only while holding the source diary's exclusive lock. Raw records
// (including v1/v2) are copied verbatim. Validate both raw and application views.
export async function copyDiaryToEmptyDatabase({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB },
  source, expected, migrationId, checkSource, markPending) {
  const original = JSON.stringify(source.workouts);
  checkDiaryLimits(measureDiary(expected, source.workouts, diaryState(source.workouts, migrationId, source.version)));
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
  const archive = snapshotArchive({ name, getFactory });

  async function run(mode, action, auxiliary, verify, trashId) {
    const db = await openDatabase(getFactory(), name);
    try {
      return await transact(db, mode, (rows, state, records, meta, selected) => {
        if (migrationId && state?.migrationId !== migrationId) {
          throw new DiaryReadError(new Error('Не найдена перенесённая база дневника.'));
        }
        return action(rows, state, records, meta, selected);
      }, verify, auxiliary, trashId);
    }
    finally { db.close(); }
  }

  async function getAll() {
    try {
      return await run('readonly', (rows, state) => {
        const current = snapshot(rows, state);
        return { ...current, ...limitStatus(measureDiary(current.workouts, rows, state)) };
      });
    }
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
    const replacing = change.type === 'import';
    const restoring = change.type === 'restore';
    const deleting = !replacing && !restoring && !change.after;
    try {
      let protection;
      if (replacing) {
        const original = await run('readonly', (rows, state) => {
          let count;
          try { count = snapshot(rows, state).workouts.length; }
          catch (error) { if (!(error instanceof DiaryReadError)) throw error; count = null; }
          return { data: JSON.stringify({ state, rows }), count };
        });
        protection = await makeSnapshot('indexeddb', original.data, original.count, change.selected ? 'restore' : 'import');
        // Run the actual restore decoder before allowing the destructive transaction.
        if (original.count !== null) decodeSnapshot(protection, migrationId);
      }
      saved = await run('readwrite', (rows, state, records, meta, selected) => {
        let current;
        try { current = snapshot(rows, state); }
        catch (error) {
          if (!replacing || !(error instanceof DiaryReadError)) throw error;
          current = error;
        }
        if (replacing && (current.revision !== change.expectedRevision || protection.data !== JSON.stringify({ state, rows }))) {
          throw new Error('Дневник изменился в другой вкладке. Импорт отменён. Проверьте дневник и выберите файл заново.');
        }
        const next = replacing ? change.workouts : restoring ? restoreInto(current.workouts, selected)
          : applyWorkoutChange(current.workouts, change);
        const reducing = deleting || Boolean(change.before);
        const workouts = validateDiary(next, reducing);
        const revision = crypto.randomUUID();
        if (replacing) {
          appendSnapshot(records.transaction, protection, change.selected);
          records.clear();
          for (const workout of change.original?.rows ?? workouts) records.add(workout);
        } else if (restoring) {
          // add() also enforces uniqueness at the database level.
          addChecked(records, selected.workout, selected.workoutId);
          records.transaction.objectStore('trash').delete(selected.trashId);
        } else if (change.after) {
          records.put(workouts.find(item => item.id === change.after.id));
        } else {
          const id = change.before.id;
          const version = state.legacyIds?.includes(id) ? state.legacyVersion : 4;
          const entry = trashEntry(rows.find(row => row.id === id), state.order.indexOf(id), version);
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
        // Unchanged rows may still be stored in an older format. Size the exact
        // records queued above, including the raw row coming back from trash.
        let stored = change.original?.rows ?? workouts;
        if (!replacing) {
          const existing = new Map(rows.map(row => [row.id, row]));
          if (restoring) existing.set(selected.workoutId, selected.workout);
          stored = workouts.map(row => row.id === change.after?.id ? row : existing.get(row.id));
        }
        const usage = measureDiary(workouts, stored, updated);
        checkDiaryLimits(usage, reducing && exceedsLimits(usage) ? measureDiary(current.workouts, rows, state) : null);
        meta.put(updated, 'diary');
        return { workouts, revision, previous: replacing ? undefined : current.workouts, ...limitStatus(usage) };
      }, replacing ? 'snapshots' : (deleting || restoring) ? 'trash' : null, change.original && ((rows, state) => {
        if (JSON.stringify(orderedRows(rows, state)) !== JSON.stringify(change.original.rows) ||
            JSON.stringify(snapshot(rows, state).workouts) !== JSON.stringify(change.workouts)) {
          throw new Error('Восстановленные записи не совпадают со снимком. Дневник не изменён.');
        }
      }), change.trashId);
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
    listTrash: () => manageTrash({ name, getFactory }, 'list'),
    pruneTrash: () => manageTrash({ name, getFactory }, 'prune'),
    purgeWorkout: trashId => manageTrash({ name, getFactory }, 'purge', [trashId]),
    clearTrash: ids => manageTrash({ name, getFactory }, 'clear', [...ids]),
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
