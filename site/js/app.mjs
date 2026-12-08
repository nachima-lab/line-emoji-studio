import { createSeries, createWork, now, kinds, requireValue } from './model.mjs';
import { openDatabase, repository } from './db.mjs';
import { createSaveQueue } from './save.mjs';
import { exportBackup, inspectBackup, duplicateBackup } from './backup.mjs';
import { readRoute, routes } from './router.mjs';
import * as views from './views.mjs';

const page = document.querySelector('#page');
const crumbs = document.querySelector('#breadcrumbs');
const status = document.querySelector('#save-status');
const saveText = document.querySelector('#save-text');
const notice = document.querySelector('#notice');
const retry = document.querySelector('#retry');
const backupLink = document.querySelector('#backup-link');
const prefix = 'line-emoji-studio:';
const journal = {
  getItem: key => localStorage.getItem(prefix + key),
  setItem: (key, value) => localStorage.setItem(prefix + key, value),
  removeItem: key => localStorage.removeItem(prefix + key)
};

function announce(text) {
  notice.textContent = text;
  notice.hidden = !text;
}

function showSave({ state, lastSaved, failure, journalError }) {
  status.dataset.state = state;
  const labels = {
    saved: lastSaved ? '保存済み（' + new Date(lastSaved).toLocaleString('ja-JP') + '）' : '未保存の変更はありません',
    saving: '保存中', dirty: '未保存の変更あり', failed: '保存失敗 — ' + failure
  };
  saveText.textContent = [labels[state], journalError].filter(Boolean).join(' ');
  retry.hidden = !['failed', 'dirty'].includes(state);
  backupLink.hidden = state !== 'failed';
}

async function start() {
  const repo = repository(await openDatabase());
  const snapshot = await repo.load();
  const tables = Object.fromEntries(Object.entries(snapshot).map(([store, rows]) =>
    [store, new Map(rows.map(row => [row.id, row]))]));
  let busy = false;

  const marker = tables.meta.get('lastWrite')?.time;
  let completedAt;
  try {
    const completed = JSON.parse(journal.getItem('completed') || 'null');
    if (marker && completed?.marker === marker) completedAt = completed.at;
  } catch {}
  const queue = createSaveQueue({ repo, journal, notify: showSave, committedAt: completedAt });
  queue.recover(apply, snapshot);

  function apply(store, row) {
    if (row.deleted) tables[store].delete(row.id);
    else tables[store].set(row.id, row);
  }

  function stage(store, row) {
    requireValue(!busy, '別の保存操作の完了後にもう一度お試しください。');
    queue.stage(store, row);
    apply(store, row);
  }

  function go(route, text) {
    announce(text);
    if (location.hash === route) render();
    else location.hash = route;
  }

  async function exclusive(run) {
    requireValue(!busy, '別の保存操作の完了後にもう一度お試しください。');
    busy = true;
    try { return await run(); }
    finally { busy = false; }
  }

  async function commitNow(changes, options) {
    requireValue(await queue.drain(), '上部の「保存を再試行する」で未保存の変更を保存してください。');
    const marker = now();
    showSave({ state: 'saving' });
    try {
      await repo.commit({ ...changes, meta: [{ id: 'lastWrite', time: marker }] }, options);
      try { journal.setItem('completed', JSON.stringify({ marker, at: now() })); } catch {}
      for (const [store, rows] of Object.entries(changes)) for (const row of rows) apply(store, row);
      queue.markCommitted();
    } catch (error) {
      queue.publish();
      throw error;
    }
  }

  const commands = {
    async addSeries(type, values) {
      const row = createSeries(type, values);
      stage('series', row);
      const saved = await queue.flush();
      go(routes.detail(row), saved ? 'シリーズを作成しました。次は作品セットを作成できます。'
        : 'シリーズを作成しました。保存を再試行してください。');
    },
    editSeries(id, key, value) {
      const row = tables.series.get(id);
      if (key === 'name' && !value.trim()) {
        if (row.draftName !== value) stage('series', { ...row, draftName: value, updatedAt: now() });
        throw new Error('シリーズ名を入力してください。未入力の状態は下書きとして保持します。');
      }
      if (row.settings[key] !== value || (key === 'name' && row.draftName !== undefined)) {
        const updated = { ...row, settings: { ...row.settings, [key]: value }, updatedAt: now() };
        if (key === 'name') delete updated.draftName;
        stage('series', updated);
      }
    },
    async addWork(series, values) {
      series = tables.series.get(series.id);
      requireValue(series.draftName === undefined && series.settings.name.trim(), 'シリーズ共通設定でシリーズ名を入力してください。');
      const row = createWork(series, values);
      stage('works', row);
      const saved = await queue.flush();
      go(routes.work(row), saved ? '作品セットを作成しました。制作工程を確認できます。'
        : '作品セットを作成しました。保存を再試行してください。');
    },
    async removeSeries(series) {
      try {
        await exclusive(async () => {
          const deletion = rows => rows.filter(row => row.seriesId === series.id).map(row => ({ id: row.id, deleted: true }));
          await commitNow({ series: [{ id: series.id, deleted: true }],
            works: deletion([...tables.works.values()]), images: deletion([...tables.images.values()]) });
        });
        go(routes.series(series.type), 'シリーズと関連作品を削除しました。');
      } catch (error) {
        announce('シリーズを削除できませんでした。' + error.message);
      }
    },
    getWork: id => tables.works.get(id),
    async download(id) {
      const work = tables.works.get(id);
      const series = tables.series.get(work.seriesId);
      const { draftName, ...committedSeries } = series;
      const archive = await exportBackup(globalThis.JSZip, committedSeries, work, [...tables.images.values()]);
      const url = URL.createObjectURL(archive);
      const anchor = views.el('a', { href: url, download: 'LINE制作室_バックアップ_提出不可_' + now().slice(0, 10) + '_' + id.slice(0, 8) + '.zip' });
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      const current = tables.works.get(id);
      if (current === work) stage('works', { ...work, backupAt: now() });
      void queue.flush();
      announce('バックアップZIPを書き出しました。ファイルの保存先を確認してください。');
    },
    inspect: file => inspectBackup(globalThis.JSZip, file),
    async restore(source) {
      const rows = duplicateBackup(source);
      await exclusive(() => commitNow(rows, { insert: true }));
      go(routes.work(rows.works[0]), '親シリーズと作品セットを複製復元しました。');
    },
    async testFailure() {
      if (busy) return;
      await queue.drain();
      queue.failNext();
      stage('meta', { id: 'diagnostic', updatedAt: now() });
      await queue.flush();
    }
  };

  function render() {
    const route = readRoute();
    const series = tables.series.get(route.seriesId);
    const work = tables.works.get(route.workId);
    const works = [...tables.works.values()];
    const chain = [views.el('a', { href: routes.home }, 'ホーム')];
    if (route.type) chain.push(views.el('a', { href: routes.series(route.type) }, kinds[route.type]));
    if (series && series.type === route.type) chain.push(views.el('a', { href: routes.detail(series) }, series.settings.name || 'シリーズ'));
    crumbs.replaceChildren(...chain.flatMap((item, i) => i ? [' › ', item] : [item]));

    let content;
    switch (route.page) {
      case 'home': content = views.home(); break;
      case 'works': content = views.allWorks(works); break;
      case 'restore': content = views.restore(commands); break;
      case 'diagnostics': content = views.diagnostics(Object.fromEntries(Object.entries(tables).map(([key, table]) => [key, [...table.values()]])), commands); break;
      case 'series': content = views.seriesList(route.type, [...tables.series.values()].filter(row => row.type === route.type), commands); break;
      case 'detail':
        if (series?.type === route.type) content = views.seriesDetail(series, works.filter(row => row.seriesId === series.id), commands, route.confirmDelete);
        break;
      case 'work':
        if (series?.type === route.type && work?.seriesId === series.id) content = views.workDetail(work, commands);
        break;
    }
    page.replaceChildren(...(content ?? [views.el('h1', {}, '画面が見つかりません'), views.el('a', { href: routes.home }, 'ホームへ戻る')]).filter(Boolean));
  }

  retry.addEventListener('click', () => queue.drain());
  addEventListener('hashchange', () => {
    render();
    window.scrollTo(0, 0);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && queue.isPending()) void queue.flush();
  });
  addEventListener('pagehide', () => { if (queue.isPending()) void queue.flush(); });
  render();
}

function startupError(error) {
  showSave({ state: 'failed', failure: error.message });
  retry.hidden = true;
  backupLink.hidden = true;
  page.replaceChildren(views.el('p', { role: 'alert' }, error.message),
    views.el('button', { onclick: () => location.reload() }, '制作室を開き直す'));
}

if (navigator.locks) {
  let release;
  const lockName = 'line-emoji-studio-editor';
  addEventListener('pagehide', () => { release?.(); });
  addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  navigator.locks.request(lockName, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('別のタブで制作室が開いています。先にそのタブを閉じてください。');
    const closed = new Promise(resolve => { release = resolve; });
    await start();
    await closed;
  }).catch(startupError);
} else {
  start().catch(startupError);
}
