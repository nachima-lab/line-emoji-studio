import { maxBackgroundFringeStrength } from './image-pixels.mjs';
import { readCustomFont } from './custom-fonts.mjs';
import { validateTextParts, validateTextPresets, validateRecentTextStyle, validColor, rememberTextColor } from './text-model.mjs';
import { letteringView } from './lettering-view.mjs';
import { consultationBox, consultationPrompt } from './consultation.mjs';
import { createSeries, createWork, createImage, now, kinds, requireValue, workTitle } from './model.mjs';
import { openDatabase, repository } from './db.mjs';
import { createSaveQueue } from './save.mjs';
import { exportBackup, inspectBackup, duplicateBackup } from './backup.mjs';
import { readRoute, routes } from './router.mjs';
import * as views from './views.mjs';
import { appendDesignChange, previewDesign, applyDesign, newSeriesDesign } from './design.mjs';
import { itemEditor, importView, exportView } from './design-views.mjs';
import { renderSettings, rememberBatch, batchFor, replaceBatch, registerImageRows, reviseFrame, reviewImage, matchDuplicates } from './production.mjs';
import { imageProcessor } from './image-client.mjs';
import { productionView, sheetView, looseView } from './production-views.mjs';
import { imageEditor, reviewView } from './image-review-views.mjs';

import { publication, submissionKey, withTagDrafts } from './submission.mjs';
import { submissionView, publicationView, tagsView } from './submission-views.mjs';

const page = document.querySelector('#page');
const masthead = document.querySelector('.masthead');
const crumbs = document.querySelector('#breadcrumbs');
const status = document.querySelector('#save-status');
const saveText = document.querySelector('#save-text');
const notice = document.querySelector('#notice');
const noticeMessage = document.querySelector('#notice-message');
document.querySelector('#notice-close').addEventListener('click', () => announce(''));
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
  noticeMessage.textContent = text;
  notice.hidden = !text;
}

function showSave({ state, lastSaved, journalError }) {
  status.dataset.state = state;
  const labels = {
    saved: lastSaved ? '保存済み（' + new Date(lastSaved).toLocaleString('ja-JP') + '）' : '未保存の変更はありません',
    saving: '保存中…', dirty: '保存中…（端末への反映待ち）', failed: '端末への保存に失敗しました。「保存を再試行する」を押してください。改善しない場合は、作品をバックアップしてタブを開き直してください。'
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
  let activeOperation;
  const submissions = new Map();
  let lastStorageError = '';
  let simulateImageFailure = false;
  const processor = imageProcessor();
  const imageUrls = new Set();
  const runtime = {
    run: (request, progress) => processor.run({ ...request, customFonts: request.settings?.textParts?.length
      ? commands.getFonts(readRoute().seriesId) : undefined }, progress), cancel: processor.cancel,
    url(blob) {
      const url = URL.createObjectURL(blob);
      imageUrls.add(url);
      return url;
    },
    release(url) { URL.revokeObjectURL(url); imageUrls.delete(url); },
    clearUrls() { for (const url of imageUrls) runtime.release(url); }
  };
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
    if (state.failure) lastStorageError = state.failure;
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
    try {
      activeOperation = run();
      return await activeOperation;
    } finally {
      activeOperation = undefined;
      busy = false;
    }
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
      lastStorageError = error.message || error.name;
      throw new Error('端末への保存に失敗しました。もう一度操作を試し、改善しない場合は作品をバックアップしてタブを開き直してください。');
    }
  }

  function reviseDesigns(workId, transform, workPatch = {}) {
    const work = tables.works.get(workId);
    const designs = work.designs.map(transform);
    if (designs.some((item, index) => item !== work.designs[index])) {
      stage('works', { ...work, ...workPatch, designs: matchDuplicates(designs), updatedAt: now() });
    }
  }

  const commands = {
    async importNewWork(type, text) {
      const { series, work } = newSeriesDesign(text, type);
      await exclusive(() => commitNow({ series: [series], works: [work] }));
      go(routes.work(work), '作品セットを作成しました。');
    },
    flushEdits: () => queue.drain(),
    rememberImage(id, number) {
      const work = tables.works.get(id);
      if (work.lastImageNumber !== number) stage('works', { ...work, lastImageNumber: number });
    },
    async addStandalone(type, values) {
      const series = createSeries(type, {}, { standalone: true });
      const work = createWork(series, { ...values, referenceMode: 'work' });
      await exclusive(() => commitNow({ series: [series], works: [work] }));
      go(routes.work(work), '作品セットを作成しました。');
    },
    async promoteWork(work, name) {
      name = name.trim();
      requireValue(name, 'シリーズ名を入力してください。');
      await exclusive(async () => {
        const series = tables.series.get(work.seriesId);
        requireValue(series?.settings.name === '' && tables.works.has(work.id), 'この作品はシリーズ化できません。');
        await commitNow({ series: [{ ...series, settings: { ...series.settings, name }, updatedAt: now() }] });
      });
      go(routes.detail(tables.series.get(work.seriesId)), 'シリーズを作成しました。');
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
    previewImport(workId, text, allowPartial = false) {
      const work = tables.works.get(workId);
      const series = tables.series.get(work.seriesId);
      return { ...previewDesign(text, series, work, { offerShared: Boolean(series.settings.name), allowPartial }),
        siblingCount: [...tables.works.values()].filter(row => row.seriesId === work.seriesId && row.id !== work.id).length };
    },
    async applyImport(plan, keeps, shared, selectedNumbers) {
      requireValue(!busy, '別の保存操作の完了後にもう一度お試しください。');
      requireValue(tables.series.get(plan.series.id) === plan.series && tables.works.get(plan.work.id) === plan.work,
        '確認後に作品またはシリーズが更新されました。内容を確認し直してください。');
      const { series, work } = applyDesign(plan, keeps, shared, selectedNumbers);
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
      const next = key === 'characterDesign' ? { ...row.characterDesign, text: value }
        : scope === 'series' && key === 'referenceRole' && value === '' ? undefined : value;
      if (key === 'characterDesign' ? row.characterDesign?.text === value : row[key] === next) return;
      const revised = { ...row, [key]: next, updatedAt: now() };
      if (next === undefined) delete revised[key];
      stage(scope, revised);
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
      requireValue(series.draftName === undefined && series.settings.name.trim(), 'シリーズの決めごとでシリーズ名を入力してください。');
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
            works: deletion([...tables.works.values()]), images: deletion([...tables.images.values()]), fonts: deletion([...tables.fonts.values()]) });
        });
        go(routes.series(series.type), 'シリーズと関連作品を削除しました。');
      } catch (error) {
        announce('シリーズを削除できませんでした。' + error.message);
      }
    },
    async removeWork(work, series) {
      if (!series.settings.name) {
        await exclusive(() => {
          const owned = store => [...tables[store].values()].filter(row => row.seriesId === series.id)
            .map(row => ({ id: row.id, deleted: true }));
          return commitNow({ series: [{ id: series.id, deleted: true }], works: [{ id: work.id, deleted: true }],
            images: owned('images'), fonts: owned('fonts') });
        });
        submissions.delete(work.id);
        go(routes.all, '作品セットを削除しました。');
        return;
      }
      await exclusive(() => commitNow({ works: [{ id: work.id, deleted: true }],
        images: [...tables.images.values()].filter(image => image.workId === work.id).map(image => ({ id: image.id, deleted: true })) }));
      submissions.delete(work.id);
      go(routes.detail(series), '作品セットを削除しました。');
    },
    getFonts: id => [...tables.fonts.values()].filter(font => font.seriesId === id),
    fontInUse: (id, fontId) => tables.series.get(id).textPresets?.some(preset => preset.fontId === fontId)
      || [...tables.works.values()].some(work => work.seriesId === id && (work.lastTextStyle?.fontId === fontId ||
        work.designs.some(item => item.imageProduction?.settings?.textParts?.some(part => part.fontId === fontId)))),
    async addFont(seriesId, file, name) {
      const { id: fontId, ...font } = await readCustomFont(file, name);
      await exclusive(() => commitNow({
        series: [{ ...tables.series.get(seriesId), updatedAt: now() }],
        fonts: [{ ...font, id: seriesId + ':' + fontId, fontId, seriesId }]
      }));
    },
    async renameFont(id, value) {
      const name = value.trim();
      requireValue(name && name.length <= 60, 'フォントの表示名を1〜60文字で入力してください。');
      await exclusive(async () => {
        const font = tables.fonts.get(id);
        requireValue(font, '変更するフォントが見つかりません。');
        if (font.name === name) return;
        const series = tables.series.get(font.seriesId);
        await commitNow({ fonts: [{ ...font, name }], series: [{ ...series, updatedAt: now() }] });
      });
    },
    async removeFont(font) {
      await exclusive(async () => {
        requireValue(await queue.drain(), '未保存の変更を先に保存してください。');
        const works = [...tables.works.values()].filter(work => work.seriesId === font.seriesId).flatMap(work => {
          const designs = work.designs.map(item => item.imageProduction?.settings?.textParts?.some(part => part.fontId === font.fontId)
            ? { ...item, imageReview: 'pending', imageProduction: { ...item.imageProduction, result: null } } : item);
          if (designs.every((item, index) => item === work.designs[index])) return [];
          submissions.delete(work.id);
          return [{ ...work, designs, finalCheck: null, updatedAt: now() }];
        });
        await commitNow({ fonts: [{ id: font.id, deleted: true }], works,
          series: [{ ...tables.series.get(font.seriesId), updatedAt: now() }] });
      });
    },
    getSeries: id => tables.series.get(id),
    getWork: id => tables.works.get(id),
    getImage: id => tables.images.get(id),
    editSubmission(id, patch) {
      const work = tables.works.get(id);
      const submission = { ...work.submission, ...patch };
      if (JSON.stringify(work.submission) === JSON.stringify(submission)) return;
      const removed = ['tab', 'main'].map(key => work.submission?.[key]?.imageId)
        .filter(imageId => imageId && !['tab', 'main'].some(key => submission[key]?.imageId === imageId)
          && !work.designs.some(item => item.imageId === imageId));
      const updated = { ...work, submission, updatedAt: now(), imageIds: work.imageIds.filter(id => !removed.includes(id)) };
      if (!removed.length) {
        stage('works', updated);
        return;
      }
      requireValue(!busy, '別の保存操作の完了後にもう一度お試しください。');
      const images = [...new Set(removed)].map(id => ({ id, deleted: true }));
      queue.stageBatch({ works: [updated], images });
      apply('works', updated);
      for (const image of images) apply('images', image);
    },
    async saveSubmissionAsset(id, key, file, runtime) {
      requireValue(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(file.type),
        'PNG、JPEG、WebP、GIF、AVIFの画像を選んでください。');
      const original = new Blob([await file.arrayBuffer()], { type: file.type });
      const work = tables.works.get(id);
      await runtime.run({ blob: original, type: work.type, accessory: key === 'main' ? [240, 240] : [96, 74],
        settings: renderSettings(work, { scale: 1, x: 0, y: 0, transparent: true, threshold: 242 }) });
      await exclusive(async () => {
        const work = tables.works.get(id);
        const image = createImage(work.seriesId, { workId: id, original, metadata: { name: file.name } });
        const submission = { ...work.submission, [key]: { imageId: image.id } };
        const previous = work.submission?.[key]?.imageId;
        const remove = previous && !['tab', 'main'].some(name => submission[name]?.imageId === previous)
          && !work.designs.some(item => item.imageId === previous);
        await commitNow({ works: [{ ...work, submission, updatedAt: now(),
          imageIds: [...work.imageIds.filter(id => !remove || id !== previous), image.id] }],
          images: [image, ...(remove ? [{ id: previous, deleted: true }] : [])] });
      });
    },
    getSubmission: id => submissions.get(id),
    saveFinalCheck(id, candidate) {
      const work = tables.works.get(id);
      requireValue(candidate.report.key === submissionKey(work), '画像または設定が変わりました。最終チェックを再実行してください。');
      stage('works', { ...work, updatedAt: now(), finalCheck: candidate.report });
      // Keep only the most recently checked ZIP and preview set in memory.
      submissions.clear();
      submissions.set(id, candidate);
    },
    editPublication(id, patch) {
      const work = tables.works.get(id);
      stage('works', { ...work, updatedAt: now(), publication: { ...publication(work), ...patch } });
    },
    editWorkStatus(id, status) {
      const work = tables.works.get(id);
      stage('works', { ...work, status, updatedAt: now() });
    },
    toggleApplicationPlanned(id) {
      const work = tables.works.get(id);
      stage('works', { ...work, applicationPlanned: work.applicationPlanned !== true });
    },
    applyTagDrafts(id, drafts) {
      reviseDesigns(id, item => ({ ...item, tags: drafts.get(item.number) }));
    },
    saveTags(id, number, tags) {
      requireValue(tags.length <= 9, 'タグは9個までです。');
      reviseDesigns(id, item => item.number === number ? { ...item, tags } : item);
    },
    async testReconnect() {
      await exclusive(async () => {
        requireValue(await queue.drain(), '保留中の保存を先に再試行してください。');
        const before = repo.reconnects;
        repo.disconnectForTest();
        const marker = now();
        await commitNow({ meta: [{ id: 'reconnect-diagnostic', updatedAt: marker }] });
        return repo.reconnects > before;
      });
      return repo.reconnects;
    },
    saveBatch(id, imageBatch) {
      const work = tables.works.get(id);
      if (JSON.stringify(work.imageBatch) === JSON.stringify(imageBatch)) return;
      stage('works', { ...work, imageBatch, updatedAt: now() });
    },
    saveBackgroundFringeStrength(id, value) {
      const work = tables.works.get(id);
      requireValue(Number.isInteger(value) && value >= 0 && value <= maxBackgroundFringeStrength,
        '背景色の取り方は0〜' + maxBackgroundFringeStrength + 'で指定してください。');
      if (value !== (work.backgroundFringeStrength ?? 0)) stage('works', { ...work, backgroundFringeStrength: value });
    },
    saveReviewBackground(id, background) {
      const work = tables.works.get(id);
      stage('works', { ...work, reviewBackground: background });
    },
    rememberRemakeBatch(id, batch) {
      const work = tables.works.get(id);
      const revised = rememberBatch(work, batch);
      if (revised !== work) stage('works', revised);
    },
    regroupBatch(id, batch) {
      const work = tables.works.get(id);
      const revised = replaceBatch(work, batch);
      if (revised !== work) stage('works', revised);
    },
    async registerImages(id, sources, assignments, origin, imageBatch) {
      await exclusive(async () => {
        const work = tables.works.get(id);
        const current = imageBatch ?? batchFor(work);
        const rows = registerImageRows(work, sources, assignments, origin);
        // Save a derived batch before registering images changes its eligible numbers.
        await commitNow({ works: [{ ...rows.work, ...(current.numbers.length ? { imageBatch: current } : {}) }], images: rows.images });
      });
    },
    async commitImageEdit(id, number, transform) {
      await exclusive(async () => {
        requireValue(await queue.drain(), '保存に失敗しました。上部から保存を再試行してください。');
        const work = tables.works.get(id);
        const designs = work.designs.map(item => item.number === number ? transform(item) : item);
        await commitNow({ works: [{ ...work, designs: matchDuplicates(designs), updatedAt: now() }] });
      });
    },
    changeFrames(id, numbers, changes, lastWhiteThreshold) {
      const targets = new Set(numbers);
      reviseDesigns(id, item => item.imageId && targets.has(item.number) ? reviseFrame(item, changes(item)) : item, lastWhiteThreshold === undefined ? {} : { lastWhiteThreshold });
    },
    changeTextParts(id, number, textParts, style) {
      validateTextParts(textParts);
      validateRecentTextStyle(style);
      reviseDesigns(id, item => item.number === number && item.imageId ? reviseFrame(item, { textParts }) : item,
        style ? { lastTextStyle: style } : {});
    },
    rememberTextColor(id, color, channel) {
      requireValue(validColor(color), '色は #RRGGBB 形式で入力してください。');
      const series = tables.series.get(id);
      const key = channel === 'outline' ? 'recentOutlineColors' : 'recentTextColors';
      const colors = rememberTextColor(series[key] ?? [], color);
      if (JSON.stringify(colors) !== JSON.stringify(series[key])) {
        stage('series', { ...series, [key]: colors, updatedAt: now() });
      }
    },
    saveTextPresets(id, textPresets) {
      validateTextPresets(textPresets);
      stage('series', { ...tables.series.get(id), textPresets, updatedAt: now() });
    },
    recordReviews(id, entries, status, manual) {
      const values = new Map(entries.map(entry => [entry.number, entry.result]));
      reviseDesigns(id, item => values.has(item.number) ? reviewImage(item, status, values.get(item.number), manual, entries.find(entry => entry.number === item.number)?.memo) : item);
    },
    saveImageResults(id, entries) {
      const values = new Map(entries.map(entry => [entry.number, entry.result]));
      reviseDesigns(id, item => {
        if (!item.imageId || !values.has(item.number)) return item;
        const result = values.get(item.number);
        if (JSON.stringify(item.imageProduction?.result) === JSON.stringify(result)) return item;
        return { ...item, imageProduction: { ...item.imageProduction, result } };
      });
    },
    storageDiagnostic: () => lastStorageError,
    simulateImageError(work) {
      simulateImageFailure = true;
      go(routes.review(work), '最初の登録画像で判定の読み込み失敗を再現します。原画は保持されます。');
    },
    async download(id) {
      const work = tables.works.get(id);
      const series = tables.series.get(work.seriesId);
      const { draftName, ...committedSeries } = series;
      const archive = await exportBackup(globalThis.JSZip, committedSeries, await withTagDrafts(work), [...tables.images.values()], commands.getFonts(series.id));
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
      go(routes.work(rows.works[0]), '作品セットを複製復元しました。');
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
    runtime.cancel();
    runtime.clearUrls();
    for (const url of previewUrls) URL.revokeObjectURL(url);
    previewUrls.clear();
    if (location.hash !== noticeRoute) announce('');
    const route = readRoute();
    const series = tables.series.get(route.seriesId);
    const work = tables.works.get(route.workId);
    const works = [...tables.works.values()];
    const chain = [views.el('a', { href: routes.home }, 'ホーム')];
    if (route.type) chain.push(views.el('a', { href: routes.series(route.type) }, kinds[route.type]));
    if (series?.settings.name && series.type === route.type) chain.push(views.el('a', { href: routes.detail(series) }, series.settings.name));
    const validWork = series?.type === route.type && work?.seriesId === series?.id && work;
    if (validWork && route.page !== 'work') chain.push(views.el('a', { href: routes.work(work) }, workTitle(work)));
    if (route.page === 'diagnostics') chain.push(views.el('a', { href: routes.settings }, '設定'));
    crumbs.replaceChildren(...chain.flatMap((item, i) => i ? [' › ', item] : [item]));

    let content;
    switch (route.page) {
      case 'schedule': content = views.scheduleView(works); break;
      case 'consult':
        if (validWork) content = [
          views.el('h1', {}, 'ChatGPTで相談する'),
          consultationBox('設計を相談する', consultationPrompt('design', series, work)),
          views.el('a', { href: routes.import(work), class: 'button' }, '設計の追加・変更を取り込む'),
          views.el('a', { href: routes.workReference(work) }, 'この作品の参照画像を用意する'),
          views.el('p', {}, '直接入力する（予備）は作品セットの「各番号の設計」から開けます。'),
          views.el('a', { href: routes.export(work) }, '現在の設計をファイルにまとめる'),
          views.el('a', { href: routes.work(work) }, '作品セットに戻る')
        ];
        break;
      case 'new': content = views.newWorkView(commands); break;
      case 'home': content = views.home(works); break;
      case 'works': content = views.allWorks(works); break;
      case 'restore': content = views.restore(commands); break;
      case 'settings': content = views.settings(); break;
      case 'diagnostics': content = views.diagnostics(Object.fromEntries(Object.entries(tables).map(([key, table]) => [key, [...table.values()]])), commands); break;
      case 'series':
        content = views.seriesList(route.type, [...tables.series.values()], works);
        break;
      case 'detail':
        if (series?.settings.name && series.type === route.type) content = views.seriesDetail(series, works.filter(row => row.seriesId === series.id), commands, route.confirmDelete, route.query === 'reference' || route.query === 'guide');
        break;
      case 'work':
        if (validWork) content = views.workDetail(work, series, commands, route.query === 'guide', route.confirmDelete);
        break;
      case 'submission':
        if (validWork) content = submissionView(series, work, commands, runtime);
        break;
      case 'publication':
        if (validWork) content = publicationView(series, work, commands);
        break;
      case 'tags':
        if (validWork) content = tagsView(work, commands);
        break;
      case 'production':
        if (validWork) content = productionView(series, work, commands);
        break;
      case 'sheet': {
        const query = new URLSearchParams(route.query);
        const index = query.get('sheet');
        if (validWork) content = sheetView(work, commands, runtime, /^\d+$/.test(index ?? '') ? Number(index) : null, query.get('batch'));
        break;
      }
      case 'lettering':
        if (validWork) content = letteringView(work, commands, runtime, route.number);
        break;
      case 'loose':
        if (validWork) content = looseView(work, commands, runtime, route.query === 'lettering');
        break;
      case 'review':
        if (validWork) {
          content = reviewView(series, work, commands, runtime, simulateImageFailure);
          simulateImageFailure = false;
        }
        break;
      case 'image': {
        const item = validWork && work.designs.find(row => row.number === route.number);
        if (item?.imageId) {
          content = imageEditor(series, work, item, commands, runtime);
          queueMicrotask(() => {
            if (readRoute().page === 'image' && readRoute().workId === work.id && readRoute().number === item.number) commands.rememberImage(work.id, item.number);
          });
        }
        if (item && !item.imageId) content = [views.el('h1', {}, '画像が未登録です'),
          views.el('a', { href: routes.production(work) }, '画像制作を開く')];
        break;
      }
      case 'design': {
        const item = validWork && work.designs.find(item => item.number === route.number);
        if (item) content = itemEditor(work, item, commands);
        break;
      }
      case 'import':
        if (validWork) content = importView(work, commands, new URLSearchParams(location.hash.split('?')[1]).get('number'));
        break;
      case 'export':
        if (validWork) content = exportView(series, work);
        break;
    }
    const editor = content?.[0]?.querySelector?.('.image-adjust-scroll');
    const editorOpen = Boolean(editor);
    document.documentElement.classList.toggle('image-editor-open', editorOpen);
    if (editor) editor.prepend(masthead, crumbs, status, notice);
    else if (page.contains(status)) {
      page.parentElement.before(masthead);
      page.before(crumbs, status, notice);
    }
    page.replaceChildren(...(content ?? [views.el('h1', {}, '画面が見つかりません'), views.el('a', { href: routes.home }, 'ホームへ戻る')]).filter(Boolean));
    if (['detail', 'work'].includes(route.page) && ['guide', 'reference'].includes(route.query)) {
      const target = page.querySelector(route.query === 'guide' && route.page === 'work' ? '#reference-settings' : '#reference-registration');
      if (target) requestAnimationFrame(() => {
        if (!target.isConnected) return;
        target.scrollIntoView({ block: 'start' });
      });
    }
  }

  retry.addEventListener('click', () => queue.drain());
  addEventListener('hashchange', () => {
    render();
    window.scrollTo(0, 0);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && queue.isPending()) void queue.flush();
  });
  render();
  return async () => {
    try { await activeOperation; } catch { /* The operation already reports its failure. */ }
    return queue.drain();
  };
}

function startupError() {
  saveText.textContent = '端末の保存データを開けませんでした。タブを開き直してください。';
  status.dataset.state = 'failed';
  page.replaceChildren(views.el('p', { role: 'alert' }, saveText.textContent),
    views.el('button', { onclick: () => location.reload() }, '制作室を開き直す'));
}

if (navigator.locks) {
  const lockName = 'line-emoji-studio-editor';
  async function holdLock() {
    let close;
    let flush;
    const closed = new Promise(resolve => { close = resolve; });
    async function pageHidden() {
      try { await flush?.(); }
      finally { close(); }
    }
    addEventListener('pagehide', pageHidden, { once: true });
    try {
      flush = await start();
      await closed;
    } finally {
      removeEventListener('pagehide', pageHidden);
    }
  }
  addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  navigator.locks.request(lockName, { ifAvailable: true }, lock => lock ? holdLock() : false)
    .then(acquired => {
      if (acquired !== false) return;
      saveText.textContent = '別のタブで開いているため、編集を待っています。';
      page.replaceChildren(views.el('p', { role: 'alert' }, '別のタブで制作室が開いています。そのタブを閉じると、このタブで自動的に開きます。'),
        views.el('button', { onclick: () => location.reload() }, 'このタブで開き直す'));
      return navigator.locks.request(lockName, holdLock);
    }).catch(startupError);
} else {
  start().then(flush => addEventListener('pagehide', flush)).catch(startupError);
}
