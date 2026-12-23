// Small test double for the localStorage UI tests in Node. The browser suite
// exercises real snapshot transactions, aborts, quotas and schema upgrades.
export function isolatedSnapshots() {
  const rows = [];
  const db = {
    close() {},
    transaction(name) {
      if (name !== 'snapshots') throw new Error('Unexpected store ' + name);
      const tx = { objectStore: () => store, abort() { tx.aborted = true; } };
      const store = {
        add(entry) {
          const id = rows.length + 1;
          rows.push({ ...entry, id });
          return { result: id };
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
