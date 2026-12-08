import { now } from './model.mjs';

export function createSaveQueue({ repo, journal, notify, committedAt = null, delay = 350 }) {
  const pending = new Map();
  let active = null;
  let timer;
  let failure = '';
  let journalError = '';
  let failNext = false;
  let lastSaved = committedAt;

  function publish() {
    notify({ state: failure ? 'failed' : active ? 'saving' : pending.size ? 'dirty' : 'saved',
      lastSaved, failure, journalError });
  }

  function persistJournal() {
    try {
      if (pending.size) journal.setItem('pending', JSON.stringify([...pending.values()]));
      else journal.removeItem('pending');
      journalError = '';
    } catch {
      journalError = '未保存の変更を復旧用領域に記録できません。画面を閉じる前に保存の完了を確認してください。';
    }
  }

  function stage(store, row) {
    stageBatch({ [store]: [row] });
  }

  function stageBatch(changes) {
    for (const [store, rows] of Object.entries(changes)) {
      for (const row of rows) pending.set(store + ':' + row.id, { store, row: structuredClone(row) });
    }
    persistJournal();
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
    publish();
  }

  function flush() {
    clearTimeout(timer);
    if (active) return active;
    if (!pending.size) return Promise.resolve(true);
    failure = '';
    const snapshot = [...pending.entries()];
    const changes = {};
    for (const [, { store, row }] of snapshot) (changes[store] ??= []).push(row);
    const fail = failNext;
    failNext = false;
    // The durable marker identifies the committed batch. The UI clock starts at completion.
    const marker = now();
    (changes.meta ??= []).push({ id: 'lastWrite', time: marker });
    active = (async () => {
      try {
        await repo.commit(changes, { fail });
        lastSaved = now();
        try { journal.removeItem('failure'); } catch {}
        for (const [key, entry] of snapshot) if (pending.get(key) === entry) pending.delete(key);
        persistJournal();
        // Preserve the observed completion timestamp across page loads.
        try { journal.setItem('completed', JSON.stringify({ marker, at: lastSaved })); } catch {}
        return true;
      } catch (error) {
        failure = error.message || error.name;
        try { journal.setItem('failure', failure); } catch {}
        return false;
      } finally {
        active = null;
        publish();
        if (pending.size && !failure) void flush();
      }
    })();
    publish();
    return active;
  }

  async function drain() {
    while (pending.size) if (!await flush()) return false;
    return true;
  }

  function recover(apply, committed) {
    try {
      const entries = JSON.parse(journal.getItem('pending') || '[]');
      for (const { store, row } of entries) {
        const saved = committed[store].find(item => item.id === row.id);
        if (saved && saved.updatedAt > row.updatedAt) continue;
        if (saved && JSON.stringify(saved) === JSON.stringify(row)) continue;
        pending.set(store + ':' + row.id, { store, row });
        apply(store, row);
      }
      if (entries.length) persistJournal();
      if (pending.size) failure = journal.getItem('failure') || '';
    } catch {
      journalError = '復旧用の変更を読み込めませんでした。';
    }
    publish();
    if (pending.size && !failure) timer = setTimeout(flush, delay);
  }

  return { stage, stageBatch, flush, drain, recover, publish, isPending: () => pending.size > 0,
    failNext: () => { failNext = true; },
    markCommitted: () => { lastSaved = now(); publish(); } };
}
