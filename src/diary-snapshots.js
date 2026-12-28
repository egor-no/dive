import { ARCHIVE_BYTES, MIB, SNAPSHOT_BYTES, SNAPSHOT_LIMIT } from './storage-limits.js';
export { SNAPSHOT_BYTES, SNAPSHOT_LIMIT };
// The archive shares the diary database so that both stores can commit together.
export const DEFAULT_NAME = 'nyrok.workouts';
export const SCHEMA_VERSION = 4;

export function openDatabase(factory, name, probe = false, { existingOnly = false, createOnly = false } = {}) {
  return new Promise((resolve, reject) => {
    const request = probe ? factory.open(name) : factory.open(name, SCHEMA_VERSION);
    let blocked = false, missing = false, created = false;
    request.onupgradeneeded = event => {
      // Abort creation even if another tab deleted the database before open().
      // Existing older schemas can still upgrade in the normal versioned open.
      if (blocked || probe || (existingOnly && event.oldVersion === 0) || (createOnly && event.oldVersion !== 0)) {
        missing = true;
        request.transaction.abort();
        return;
      }
      if (event.oldVersion === 0) {
        created = true;
        request.result.createObjectStore('workouts', { keyPath: 'id' });
        request.result.createObjectStore('meta');
      }
      if (event.oldVersion < 2) request.result.createObjectStore('snapshots', { keyPath: 'id', autoIncrement: true });
      if (event.oldVersion < 3) {
        const trash = request.result.createObjectStore('trash', { keyPath: 'trashId' });
        trash.createIndex('pending', 'pending');
      }
      if (event.oldVersion < 4) request.result.createObjectStore('drafts', { keyPath: 'id' });
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Закройте другие вкладки с дневником и повторите попытку.'));
    };
    request.onerror = () => missing ? resolve(null) : reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      if (createOnly && !created) {
        db.close();
        resolve(null);
        return;
      }
      if (existingOnly && db.version > SCHEMA_VERSION) {
        db.close();
        reject(new DOMException('База создана более новой версией приложения.', 'VersionError'));
        return;
      }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

// A database containing only local backup snapshots is not a migrated diary.
// An unavailable or ambiguous database is never evidence that local data is safe.
export async function existingMigration({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB } = {}, prepareLocal) {
  const factory = getFactory();
  if (factory.databases && !(await factory.databases()).some(info => info.name === name)) return null;
  const db = await openDatabase(factory, name, true);
  if (!db) return null;
  try {
    const migration = await new Promise((resolve, reject) => {
      const tx = db.transaction(['meta', 'workouts']);
      const state = tx.objectStore('meta').get('diary');
      const count = tx.objectStore('workouts').count();
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        if (state.result === undefined && !count.result) return resolve(null);
        const id = state.result?.migrationId;
        if (typeof id === 'string' && id) return resolve(id);
        reject(new Error('В IndexedDB уже есть дневник. Перезапись запрещена. Выбор прежней копии заблокирован.'));
      };
    });
    if (!migration && prepareLocal && db.objectStoreNames.contains('trash')) await prepareLocal(db);
    return migration;
  } finally { db.close(); }
}

const encoder = new TextEncoder();
const invalid = () => new Error('Снимок повреждён или изменился. Дневник не изменён.');
async function digest({ createdAt, reason, count, source, data }) {
  const header = JSON.stringify([createdAt, reason, count, source]);
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(header + '\n' + data));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function makeSnapshot(source, data, count, reason) {
  const bytes = encoder.encode(data).length;
  if (bytes > SNAPSHOT_BYTES) throw new Error(`Снимок превышает ${SNAPSHOT_BYTES / MIB} МиБ. Дневник не изменён.`);
  const entry = { createdAt: new Date().toISOString(), reason, count, source, data, bytes };
  return { ...entry, checksum: await digest(entry) };
}

// No asynchronous digest work inside a live transaction. Recheck the exact
// selected row, verify the new write, then evict the oldest entries by ID.
export function appendSnapshot(tx, entry, selected, evicted) {
  const store = tx.objectStore('snapshots');
  if (selected) {
    const check = store.get(selected.id);
    check.onsuccess = () => {
      if (JSON.stringify(check.result) !== JSON.stringify(selected)) tx.abort();
    };
  }
  const added = store.add(entry);
  const cursor = store.openCursor(null, 'prev');
  let count = 0, bytes = 0;
  cursor.onsuccess = () => {
    const item = cursor.result;
    if (!item) {
      if (!count) tx.abort();
      return;
    }
    const { id, ...value } = item.value;
    if (!count && (id !== added.result || JSON.stringify(value) !== JSON.stringify(entry))) return tx.abort();
    // A localStorage write may still fail after this transaction commits.
    // Reserve space for the source so a failed restore can always be retried.
    if (evicted && selected) {
      if (!count) { bytes = selected.bytes; count = 1; }
      if (id === selected.id) { item.continue(); return; }
    }
    bytes += encoder.encode(value.data).length;
    if (++count > SNAPSHOT_LIMIT || bytes > ARCHIVE_BYTES) {
      evicted?.push(item.value);
      item.delete();
    }
    item.continue();
  };
  return added;
}

export function snapshotArchive({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB,
  open = () => openDatabase(getFactory(), name) } = {}) {
  async function access(mode, action) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('snapshots', mode, { durability: 'strict' });
        tx.onabort = () => reject(tx.error ?? invalid());
        try {
          const request = action(tx.objectStore('snapshots'), tx);
          tx.oncomplete = () => resolve(request?.result);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      });
    } finally { db.close(); }
  }

  return {
    async listSnapshots() {
      const rows = await access('readonly', store => store.getAll());
      return rows.reverse().map(({ id, createdAt, count, reason, bytes }) => ({ id, createdAt, count, reason, bytes }));
    },
    async read(id) {
      const row = await access('readonly', store => store.get(id));
      if (!row || typeof row.data !== 'string' || encoder.encode(row.data).length !== row.bytes ||
          row.bytes > SNAPSHOT_BYTES || await digest(row) !== row.checksum) throw invalid();
      return row;
    },
    async save(entry, selected) {
      if (selected && entry.bytes + selected.bytes > ARCHIVE_BYTES) {
        throw new Error('Недостаточно места для сохранения обоих снимков. Дневник не изменён.');
      }
      // localStorage commits separately. Retain displaced entries under the
      // Web Lock until the caller knows whether the diary write succeeded.
      const evicted = [];
      try {
        const id = await access('readwrite', (_, tx) => appendSnapshot(tx, entry, selected, evicted));
        return () => access('readwrite', store => {
          store.delete(id);
          for (const previous of evicted) store.add(previous);
        });
      } catch (cause) {
        throw new Error('Не удалось сохранить обязательный снимок. Дневник не изменён. Проверьте свободное место и доступ к хранилищу.', { cause });
      }
    },
  };
}
