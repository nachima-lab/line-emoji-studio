const stores = ['series', 'works', 'images', 'meta'];
export const databaseName = 'line-emoji-studio';
export function openDatabase(name = databaseName) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      for (const store of stores) request.result.createObjectStore(store, { keyPath: 'id' });
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('別のタブがデータベースを開いています。'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

export function repository(db) {
  async function transact(names, mode, run) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode);
      let result;
      let failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('書き込みが中断されました。'));
      try {
        result = run(tx);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    });
  }
  return {
    async load() {
      const requests = await transact(stores, 'readonly', tx => stores.map(name => tx.objectStore(name).getAll()));
      return Object.fromEntries(stores.map((name, i) => [name, requests[i].result]));
    },
    commit(changes, { insert = false, fail = false } = {}) {
      return transact(stores, 'readwrite', tx => {
        for (const [storeName, rows] of Object.entries(changes)) {
          const store = tx.objectStore(storeName);
          for (const row of rows) {
            if (row.deleted) store.delete(row.id);
            else if (insert && storeName !== 'meta') store.add(row);
            else store.put(row);
          }
        }
        if (fail) throw new Error('診断用に書き込みを中断しました。');
      });
    }
  };
}
