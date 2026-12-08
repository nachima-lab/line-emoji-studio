import { createSeries, createWork, createImage, now, kinds, requireValue } from './model.mjs';
import { openDatabase, repository } from './db.mjs';
import { createSaveQueue } from './save.mjs';
import { exportBackup, inspectBackup, duplicateBackup } from './backup.mjs';
import { readRoute, routes } from './router.mjs';
import * as views from './views.mjs';
import { appendDesignChange, previewDesign, applyDesign } from './design.mjs';
import { itemEditor, importView, exportView } from './design-views.mjs';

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

let noticeRoute;
function announce(text, route = location.hash) {
  noticeRoute = route;
  notice.textContent = text;
  notice.hidden = !text;
}

function showSave({ state, lastSaved, failure, journalError }) {
  status.dataset.state = state;
  const labels = {
    saved: lastSaved ? '保存済み（' + new Date(lastSaved).toLocaleString('ja-JP') + '）' : '未保存の変更はありません',
    saving: '保存中…', dirty: '保存中…（端末への反映待ち）', failed: '保存失敗 — ' + failure
  };
  saveText.textContent = [labels[state], journalError].filter(Boolean).join(' ');
  retry.hidden = state !== 'failed';
  backupLink.hidden = state !== 'failed';
}

async function start() {
  const repo = repository(await openDatabase());
  const snapshot = await repo.load();
  const tables = Object.fromEntries(Object.entries(snapshot).map(([store, rows]) =>
    [store, new Map(rows.map(row => [row.id, row]))]));
  let busy = false;
  const drafts = new Map();
  const unsafeDrafts = new Set();
  const previewUrls = new Set();
  let journalWarning;
  let saveState;
  function updateSave() {
    if (!saveState) return;
    showSave({ ...saveState, journalError: [journalWarning, unsafeDrafts.size
      ? '貼り付けの下書きを端末に記録できません。タブを閉じる前に内容を控えてください。' : ''].filter(Boolean).join(' ') });
  }
  addEventListener('beforeunload', event => {
    if ((saveState?.state !== 'saved' && journalWarning) || unsafeDrafts.size) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  const marker = tables.meta.get('lastWrite')?.time;
  let completedAt;
  try {
    const completed = JSON.parse(journal.getItem('completed') || 'null');
    if (marker && completed?.marker === marker) completedAt = completed.at;
  } catch {}
  const queue = createSaveQueue({ repo, journal, notify: state => {
    saveState = state;
    journalWarning = state.journalError;
    updateSave();
  }, committedAt: completedAt });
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
    announce(text, route);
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
    applySeriesSettings(id, values) {
      const row = tables.series.get(id);
      requireValue(!Object.hasOwn(values, 'name') || values.name.trim(), 'シリーズ名を入力してください。');
      if (!Object.keys(values).length) return;
      const updated = { ...row, settings: { ...row.settings, ...values }, updatedAt: now() };
      if (Object.hasOwn(values, 'name')) delete updated.draftName;
      stage('series', updated);
    },
    editDesign(workId, itemId, key, value, editSession) {
      const work = tables.works.get(workId);
      const item = work.designs.find(design => design.id === itemId);
      const revised = appendDesignChange(item, { [key]: value }, 'manual', editSession);
      if (revised !== item) stage('works', { ...work, updatedAt: now(),
        designs: work.designs.map(design => design.id === itemId ? revised : design) });
      return revised;
    },
    getDraft(key) {
      if (drafts.has(key)) return drafts.get(key);
      try { return journal.getItem('draft:' + key) ?? ''; }
      catch { return ''; }
    },
    setDraft(key, text) {
      drafts.set(key, text);
      try {
        if (text) journal.setItem('draft:' + key, text);
        else journal.removeItem('draft:' + key);
        unsafeDrafts.delete(key);
      } catch {
        if (text) unsafeDrafts.add(key);
        else unsafeDrafts.delete(key);
      }
      updateSave();
    },
    previewImport(workId, text) {
      const work = tables.works.get(workId);
      return previewDesign(text, tables.series.get(work.seriesId), work);
    },
    async applyImport(plan, keeps) {
      requireValue(!busy, '別の保存操作の完了後にもう一度お試しください。');
      requireValue(tables.series.get(plan.series.id) === plan.series && tables.works.get(plan.work.id) === plan.work,
        '確認後に作品またはシリーズが更新されました。内容を確認し直してください。');
      const { series, work } = applyDesign(plan, keeps);
      const changes = {};
      if (series !== plan.series) changes.series = [series];
      if (work !== plan.work) changes.works = [work];
      if (!Object.keys(changes).length) return !queue.isPending();
      queue.stageBatch(changes);
      for (const [store, rows] of Object.entries(changes)) apply(store, rows[0]);
      return queue.drain();
    },
    editReferenceSettings(scope, id, key, value) {
      const row = tables[scope].get(id);
      const next = key === 'characterDesign' ? { ...row.characterDesign, text: value } : value;
      if (key === 'characterDesign' ? row.characterDesign?.text === value : row[key] === value) return;
      stage(scope, { ...row, [key]: next, updatedAt: now() });
    },
    referenceImage(scope, id) {
      const row = tables[scope].get(id);
      return row.imageIds.map(imageId => tables.images.get(imageId)).find(image => image?.role === 'reference');
    },
    previewUrl(blob) {
      const url = URL.createObjectURL(blob);
      previewUrls.add(url);
      return url;
    },
    async saveReferenceImage(scope, id, file) {
      await exclusive(async () => {
        const row = tables[scope].get(id);
        const old = commands.referenceImage(scope, id);
        if (!file && !old) return;
        const images = old ? [{ id: old.id, deleted: true }] : [];
        const imageIds = row.imageIds.filter(imageId => imageId !== old?.id);
        if (file) {
          requireValue(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(file.type),
            'PNG、JPEG、WebP、GIF、AVIFの画像を選んでください。');
          // Materialize file-picker bytes before IndexedDB takes ownership of the blob.
          const original = new Blob([await file.arrayBuffer()], { type: file.type });
          const objectUrl = URL.createObjectURL(original);
          const image = new Image();
          try {
            image.src = objectUrl;
            await image.decode();
          } catch {
            throw new Error('画像を読み込めませんでした。ファイル形式と内容を確認してください。');
          } finally {
            URL.revokeObjectURL(objectUrl);
          }
          const record = createImage(scope === 'series' ? row.id : row.seriesId, {
            workId: scope === 'series' ? null : row.id, role: 'reference', original,
            metadata: { name: file.name, width: image.naturalWidth, height: image.naturalHeight }
          });
          images.push(record);
          imageIds.unshift(record.id);
        }
        await commitNow({ [scope]: [{ ...row, imageIds, updatedAt: now() }], images });
      });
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
    for (const url of previewUrls) URL.revokeObjectURL(url);
    previewUrls.clear();
    if (location.hash !== noticeRoute) announce('');
    const route = readRoute();
    const series = tables.series.get(route.seriesId);
    const work = tables.works.get(route.workId);
    const works = [...tables.works.values()];
    const chain = [views.el('a', { href: routes.home }, 'ホーム')];
    if (route.type) chain.push(views.el('a', { href: routes.series(route.type) }, kinds[route.type]));
    if (series && series.type === route.type) chain.push(views.el('a', { href: routes.detail(series) }, series.settings.name || 'シリーズ'));
    const validWork = series?.type === route.type && work?.seriesId === series?.id && work;
    if (validWork && route.page !== 'work') chain.push(views.el('a', { href: routes.work(work) }, work.name));
    if (route.page === 'diagnostics') chain.push(views.el('a', { href: routes.settings }, '設定'));
    crumbs.replaceChildren(...chain.flatMap((item, i) => i ? [' › ', item] : [item]));

    let content;
    switch (route.page) {
      case 'home': content = views.home(); break;
      case 'works': content = views.allWorks(works); break;
      case 'restore': content = views.restore(commands); break;
      case 'settings': content = views.settings(); break;
      case 'diagnostics': content = views.diagnostics(Object.fromEntries(Object.entries(tables).map(([key, table]) => [key, [...table.values()]])), commands); break;
      case 'series': content = views.seriesList(route.type, [...tables.series.values()].filter(row => row.type === route.type), commands); break;
      case 'detail':
        if (series?.type === route.type) content = views.seriesDetail(series, works.filter(row => row.seriesId === series.id), commands, route.confirmDelete);
        break;
      case 'work':
        if (validWork) content = views.workDetail(work, series, commands);
        break;
      case 'design': {
        const item = validWork && work.designs.find(item => item.number === route.number);
        if (item) content = itemEditor(work, item, commands);
        break;
      }
      case 'import':
        if (validWork) content = importView(work, commands);
        break;
      case 'export':
        if (validWork) content = exportView(series, work);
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
