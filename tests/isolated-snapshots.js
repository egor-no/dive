// Small test double for the localStorage UI tests in Node. The browser suite
// exercises real snapshot transactions, aborts, quotas and schema upgrades.
export function isolatedSnapshots() {
  const rows = [];
  const trash = new Map();
  const db = {
    close() {},
    transaction(name) {
      if (name === 'trash') {
        const request = result => {
          const req = { result: structuredClone(result) };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        };
        const store = {
          getAll: () => request([...trash.values()]),
          get: key => request(trash.get(key)),
          add: row => trash.set(row.trashId, structuredClone(row)),
          put: row => trash.set(row.trashId, structuredClone(row)),
          delete: key => trash.delete(key),
          index: () => ({ getAll: flag => request([...trash.values()].filter(row => row.pending === flag)) }),
        };
        const tx = { objectStore: () => store, abort() { tx.aborted = true; } };
        store.transaction = tx;
        queueMicrotask(() => queueMicrotask(() => tx.aborted ? tx.onabort() : tx.oncomplete()));
        return tx;
      }
      if (name !== 'snapshots') throw new Error('Unexpected store ' + name);
      const tx = { objectStore: () => store, abort() { tx.aborted = true; } };
      const store = {
        add(entry) {
          const id = entry.id ?? (rows.at(-1)?.id ?? 0) + 1;
          rows.push({ ...entry, id });
          rows.sort((a, b) => a.id - b.id);
          return { result: id };
        },
        delete(id) {
          const index = rows.findIndex(row => row.id === id);
          if (index >= 0) rows.splice(index, 1);
        },
        getAll() { return { result: [...rows] }; },
        get(id) {
          const request = { result: rows.find(row => row.id === id) };
          queueMicrotask(() => request.onsuccess?.());
          return request;
        },
        openCursor() {
          const request = {};
          let index = rows.length;
          function next() {
            const value = rows[--index];
            request.result = value && { value, continue: next, delete() { rows.splice(index, 1); } };
            request.onsuccess();
          }
          queueMicrotask(next);
          return request;
        },
      };
      queueMicrotask(() => queueMicrotask(() => tx.aborted ? tx.onabort() : tx.oncomplete()));
      return tx;
    },
  };
  return {
    async databases() { return []; },
    open() {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
}
