import { DEFAULT_NAME, openDatabase } from './diary-snapshots.js';

class DraftConflict extends Error {}

// Both diary adapters use this store. Drafts never enter the workout collection.
export function createDraftStore({ name = DEFAULT_NAME, getFactory = () => globalThis.indexedDB } = {}) {
  async function change(id, expected, data) {
    const db = await openDatabase(getFactory(), name);
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('drafts', 'readwrite');
        const store = tx.objectStore('drafts');
        const read = store.get(id);
        let error, saved;
        tx.oncomplete = () => resolve(saved);
        tx.onabort = () => reject(error || tx.error || new Error('Запись черновика прервана.'));
        read.onsuccess = () => {
          try {
            if ((read.result?.revision ?? null) !== expected) {
              throw new DraftConflict('Черновик изменён или удалён в другой вкладке. Откройте список заново.');
            }
            if (data) {
              saved = { ...data, id, revision: crypto.randomUUID(), updatedAt: Date.now() };
              store.put(saved);
            } else store.delete(id);
          } catch (reason) { error = reason; tx.abort(); }
        };
      });
    } finally { db.close(); }
  }
  return {
    async list() {
      const factory = getFactory();
      if (factory.databases && !(await factory.databases()).some(info => info.name === name)) return [];
      const db = await openDatabase(factory, name, true);
      if (!db) return [];
      try {
        if (!db.objectStoreNames.contains('drafts')) return [];
        return await new Promise((resolve, reject) => {
          const tx = db.transaction('drafts');
          const read = tx.objectStore('drafts').getAll();
          tx.onabort = () => reject(tx.error);
          tx.oncomplete = () => resolve(read.result.sort((a, b) => b.updatedAt - a.updatedAt));
        });
      } finally { db.close(); }
    },
    save: draft => change(draft.id, draft.revision ?? null, draft),
    remove: draft => change(draft.id, draft.revision),
  };
}

export function autosaveDraft(store, initial, capture, report) {
  let current = initial;
  let timer, pending = Promise.resolve(true), dirty = false, stopped = false;
  function flush() {
    clearTimeout(timer);
    if (!dirty || stopped) return pending;
    let state;
    try { state = capture(); }
    catch { report('Не удалось прочитать поля формы для автосохранения.'); return Promise.resolve(false); }
    dirty = false;
    pending = pending.then(async () => {
      try {
        current = await store.save({ ...current, state });
        report('');
      } catch (error) {
        if (!(error instanceof DraftConflict)) throw error;
        // Never overwrite another tab's revision, even when both resumed the same form.
        current = await store.save({ ...current, state, id: crypto.randomUUID(), revision: null });
        report('Черновик изменён в другой вкладке. Ваши изменения сохранены отдельным черновиком.');
      }
      return true;
    }).catch(() => {
      dirty = true;
      report('Не удалось сохранить черновик. Не закрывайте форму. Проверьте доступ к хранилищу и свободное место.');
      return false;
    });
    return pending;
  }
  const hide = () => { if (document.hidden) flush(); };
  document.addEventListener('visibilitychange', hide);
  window.addEventListener('pagehide', flush);
  return {
    schedule() {
      if (stopped) return;
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(flush, 500);
    },
    flush,
    async finish() {
      stopped = true;
      clearTimeout(timer);
      // A write already in flight must finish before deleting that exact revision.
      await pending;
      if (current.revision) await store.remove(current);
    },
    dispose() {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', flush);
      return flush();
    },
  };
}
