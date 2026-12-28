import { parseBackup } from './domain.js';
import { DEFAULT_NAME, openDatabase } from './diary-snapshots.js';

export const TRASH_DAYS = 30;
const lifetime = TRASH_DAYS * 86400000;
const changed = () => new Error('Корзина изменилась. Откройте её заново и проверьте записи.');
const expired = entry => Date.parse(entry.deletedAt) + lifetime <= Date.now();

export function trashEntry(workout, position, version = 4) {
  return { trashId: crypto.randomUUID(), workoutId: workout.id, workout, position, version,
    deletedAt: new Date().toISOString() };
}

export function readTrashedWorkout(entry) {
  if (!entry || expired(entry)) throw changed();
  const [workout] = parseBackup(JSON.stringify({ version: entry.version, workouts: [entry.workout] }), undefined, { existing: true });
  if (workout.id !== entry.workoutId) throw changed();
  return workout;
}

export function restoreInto(workouts, entry) {
  if (entry?.pending) throw changed();
  const workout = readTrashedWorkout(entry);
  if (workouts.some(item => item.id === workout.id)) {
    throw new Error('Тренировка с таким ID уже есть в дневнике. Запись в корзине сохранена.');
  }
  const next = workouts.slice();
  next.splice(entry.position, 0, workout);
  return next;
}

// Read back the complete entry before allowing the transaction to commit.
export function addChecked(store, entry, key) {
  store.add(entry);
  const check = store.get(key);
  check.onsuccess = () => {
    if (JSON.stringify(check.result) !== JSON.stringify(entry)) store.transaction.abort();
  };
}

function transaction(db, action, read = store => store.getAll()) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('trash', 'readwrite', { durability: 'strict' });
    const store = tx.objectStore('trash');
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Операция с корзиной прервана.'));
    const request = read(store);
    request.onsuccess = () => {
      try { result = action(store, request.result); }
      catch (error) { failure = error; tx.abort(); }
    };
  });
}

// Called under the diary Web Lock before another write or migration. An active
// identical workout means deletion never happened or restoration succeeded.
export function settleLocalTrash(db, readDiary) {
  return transaction(db, (store, rows) => {
    if (!rows.length) return;
    let active;
    try { active = readDiary(); }
    catch { active = []; } // Keep the trash copy if the source needs recovery.
    for (const entry of rows) {
      const original = active.find(item => item.id === entry.workoutId);
      if (expired(entry) || (original && JSON.stringify(original) === JSON.stringify(readTrashedWorkout(entry)))) {
        store.delete(entry.trashId);
      } else {
        delete entry.pending;
        store.put(entry);
      }
    }
  }, store => store.index('pending').getAll(1));
}

async function withTrash({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB,
  open = () => openDatabase(getFactory(), name) }, action) {
  const db = await open();
  try { return await action(db); }
  finally { db.close(); }
}

// localStorage cannot participate in an IDB transaction. First persist a
// recoverable intent, then update the diary once, then settle the intent.
export function moveLocalWorkout(options, entry, restoreId, writeDiary, readDiary) {
  return withTrash(options, async db => {
    const staged = await transaction(db, (store, selected) => {
      if (restoreId) {
        restoreInto(readDiary(), selected);
        store.put({ ...selected, pending: 1 });
        return selected;
      }
      addChecked(store, { ...entry, pending: 1 }, entry.trashId);
      return entry;
    }, store => store.get(restoreId || entry.trashId));
    try { return writeDiary(staged); }
    finally {
      // A closed tab or a failed cleanup is handled before the next operation.
      try { await settleLocalTrash(db, readDiary); } catch { /* Keep the durable intent. */ }
    }
  });
}

export function manageTrash(options, operation, ids) {
  return withTrash(options, db => transaction(db, (store, rows) => {
    const live = rows.filter(entry => {
      if (entry.pending) return false;
      if (!expired(entry)) return true;
      store.delete(entry.trashId);
      return false;
    });
    if (operation === 'list') {
      return live.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)).map(entry => ({
        trashId: entry.trashId, deletedAt: entry.deletedAt, workout: readTrashedWorkout(entry),
      }));
    }
    if (operation === 'prune') return;
    const confirmed = new Set(ids);
    const selected = live.filter(entry => confirmed.has(entry.trashId));
    if (!selected.length || selected.length !== confirmed.size ||
        (operation === 'clear' && live.length !== confirmed.size)) throw changed();
    for (const entry of selected) store.delete(entry.trashId);
  }));
}
