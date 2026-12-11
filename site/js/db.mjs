const stores = ['series', 'works', 'images', 'meta', 'fonts'];
export const databaseName = 'line-emoji-studio';
export function openDatabase(name = databaseName) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = () => {
      for (const store of stores) {
        if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath: 'id' });
      }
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
  const name = db.name;
  let disconnected = false;
  let reopening;
  let reconnects = 0;
  function watch(connection) {
    connection.addEventListener('close', () => { if (db === connection) disconnected = true; });
    connection.addEventListener('versionchange', () => { if (db === connection) disconnected = true; });
  }
  watch(db);
  async function reconnect(connection) {
    if (connection !== db && !disconnected) return;
    reopening ??= openDatabase(name).then(next => {
      db = next;
      watch(next);
      disconnected = false;
      reconnects++;
    }).finally(() => { reopening = undefined; });
    await reopening;
  }
  function transaction(connection, names, mode, run) {
    return new Promise((resolve, reject) => {
      const tx = connection.transaction(names, mode);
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
  async function transact(names, mode, run) {
    if (disconnected) await reconnect(db);
    const connection = db;
    try {
      return await transaction(connection, names, mode, run);
    } catch (error) {
      const closed = disconnected || error.name === 'InvalidStateError'
        || ((error.name === 'UnknownError' || error.name === 'AbortError')
          && /(?:connection|database).*(?:closed|closing|lost)|(?:closed|closing|lost).*(?:connection|database)/i.test(error.message));
      if (!closed) throw error;
      await reconnect(connection);
      return transaction(db, names, mode, run);
    }
  }
  return {
    disconnectForTest() { db.close(); },
    get reconnects() { return reconnects; },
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
