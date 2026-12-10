import { cropWithin } from './image-pixels.mjs';
import { specs } from './model.mjs';
import { settingsFor } from './production.mjs';
import { routes } from './router.mjs';
import { listingFilename } from './submission.mjs';
import { el, title, note, link, select, button, labeled, actions, errorBox, message } from './ui.mjs';

export const letteringHint = '外部アプリで文字を入れたら、「画像を取り込む」のバラ画像から戻せます。';
export const letteringLabel = '文字入れ用の画像を保存する';

export function letteringView(work, commands, runtime, number) {
  const single = work.designs.find(item => item.number === number && item.imageId);
  const items = single ? [single] : [...work.designs].sort((a, b) => a.number.localeCompare(b.number));
  const spec = specs[work.type];
  const width = spec.width ?? spec.maxWidth, height = spec.height ?? spec.maxHeight;
  const size = select('書き出しサイズ', 'outputScale', {
    4: '文字入れ用・大きめ（提出サイズの4倍・' + (width * 4) + '×' + (height * 4) + 'px）',
    1: '提出サイズ（' + width + '×' + height + 'px）'
  }, 4);
  const grid = el('div', { class: 'lettering-grid' });
  const status = el('p', { role: 'status' });
  const box = errorBox();
  const result = el('div');
  const choices = [];
  const sourceUrls = new Map();
  const thumbnailStatus = el('p', { role: 'status' });
  let busy = false;
  let downloadUrl;
  function resetDownload() {
    if (downloadUrl) runtime.release(downloadUrl);
    downloadUrl = null;
    result.replaceChildren();
  }
  function refresh() {
    resetDownload();
    const selected = choices.filter(({ control }) => control.checked).length;
    save.disabled = busy || selected === 0;
    if (!busy) status.textContent = selected + '枚を選択中。';
  }
  function run(item, outputScale) {
    const source = commands.getImage(item.imageId);
    if (!source?.original) throw new Error(item.number + ' の原画を読み込めません。');
    return runtime.run({ blob: source.original, type: work.type, settings: settingsFor(item), outputScale });
  }
  for (const item of items) {
    if (!item.imageId) {
      grid.append(note(item.number + ' 未登録'));
      continue;
    }
    const control = el('input', { type: 'checkbox', 'aria-label': item.number + ' を選ぶ', onchange: refresh });
    control.checked = !!single;
    const thumb = el('img', { decoding: 'async', hidden: '', alt: '' });
    const crop = el('span', { class: 'lettering-crop image-checker', hidden: '' }, thumb);
    const label = el('span', {}, item.number);
    const row = { item, control, thumb, crop, state: 'loading' };
    choices.push(row);
    const failure = el('p', { hidden: '' });
    const tile = el('div', {}, labeled(el('span', { class: 'lettering-choice' }, crop, label), control),
      failure, button(item.number + ' のサムネイルを再試行', () => loadThumbnail(row)));
    const retry = tile.querySelector('button');
    retry.hidden = true;
    Object.assign(row, { failure, retry });
    grid.append(tile);
  }
  function showThumbnailProgress() {
    const loaded = choices.filter(row => row.state === 'loaded').length;
    const failed = choices.filter(row => row.state === 'failed').length;
    thumbnailStatus.textContent = !choices.length ? '登録済み画像はありません。'
      : loaded + '/' + choices.length + '枚のサムネイルを表示しました。'
        + (loaded + failed < choices.length ? ' 残りを読み込んでいます。' : '')
        + (failed ? ' ' + failed + '枚を読み込めませんでした。' : '');
  }
  function loadThumbnail(row) {
    const { item, thumb, crop, failure, retry } = row;
    function fail(reason) {
      row.state = 'failed';
      failure.textContent = item.number + ' ' + reason;
      failure.hidden = retry.hidden = false;
      showThumbnailProgress();
    }
    row.state = 'loading';
    failure.hidden = retry.hidden = true;
    const source = commands.getImage(item.imageId);
    if (!source?.original) {
      fail('登録した原画を開けません。');
      return;
    }
    if (!sourceUrls.has(item.imageId)) sourceUrls.set(item.imageId, runtime.url(source.original));
    thumb.onload = () => {
      if (!grid.isConnected) return;
      const { naturalWidth: width, naturalHeight: height } = thumb;
      const area = cropWithin(settingsFor(item).crop, width, height);
      crop.style.width = 'min(100%, ' + 4.5 * area.w / area.h + 'rem)';
      crop.style.aspectRatio = area.w + '/' + area.h;
      for (const [key, value] of Object.entries({ width: width / area.w, height: height / area.h,
        left: -area.x / area.w, top: -area.y / area.h })) thumb.style[key] = value * 100 + '%';
      thumb.hidden = crop.hidden = false;
      row.state = 'loaded';
      showThumbnailProgress();
    };
    thumb.onerror = () => { if (grid.isConnected) fail('このブラウザで原画を読み込めませんでした。'); };
    thumb.removeAttribute('src');
    thumb.src = sourceUrls.get(item.imageId);
    showThumbnailProgress();
  }
  function selectAll(value) {
    for (const { control } of choices) control.checked = value;
    refresh();
  }
  const all = button('全部選ぶ', () => selectAll(true));
  const none = button('選択を外す', () => selectAll(false));
  const save = button(single ? 'この画像を保存する' : '選んだ画像の保存を準備する', async () => {
    const selected = choices.filter(({ control }) => control.checked);
    const factor = Number(size.querySelector('select').value);
    busy = true;
    refresh();
    for (const { control } of choices) control.disabled = true;
    all.disabled = none.disabled = size.querySelector('select').disabled = true;
    message(box);
    try {
      const archive = selected.length > 1 ? new globalThis.JSZip() : null;
      let blob, filename;
      for (const [index, { item }] of selected.entries()) {
        status.textContent = (index + 1) + '/' + selected.length + '枚を書き出しています。';
        filename = String(Number(item.number)).padStart(work.type === 'sticker' ? 2 : 3, '0') + '.png';
        ({ png: blob } = await run(item, factor));
        if (!grid.isConnected) return;
        archive?.file(filename, await blob.arrayBuffer());
      }
      if (archive) {
        filename = listingFilename(work, '-文字入れ用.zip');
        blob = await archive.generateAsync({ type: 'blob', compression: 'STORE' });
      }
      if (!grid.isConnected) return;
      downloadUrl = runtime.url(blob);
      // Keep a real download link so Safari can save from a fresh user gesture.
      result.replaceChildren(el('a', { class: 'button primary', href: downloadUrl, download: filename }, filename + ' を端末に保存する'));
      status.textContent = selected.length + '枚の準備ができました。リンクを押して端末に保存してください。';
    } catch (error) {
      if (grid.isConnected) {
        message(box, error);
        status.textContent = '書き出しに失敗しました。もう一度保存を準備できます。';
      }
    } finally {
      busy = false;
      save.disabled = false;
      for (const { control } of choices) control.disabled = false;
      all.disabled = none.disabled = size.querySelector('select').disabled = false;
    }
  }, 'primary');
  size.addEventListener('change', refresh);
  refresh();
  queueMicrotask(() => { if (grid.isConnected) choices.forEach(loadThumbnail); });
  showThumbnailProgress();
  return [title(single ? single.number + ' の画像を保存する' : letteringLabel),
    note('位置・倍率・透過・消しゴムの調整を反映したPNGを書き出します。外部アプリで文字を入れるなら4倍、そのまま提出する画像が必要なら提出サイズを選んでください。'),
    size, single ? null : actions(all, none), thumbnailStatus, grid, save, status, box, result,
    note(letteringHint),
    actions(link('バラ画像を取り込む', routes.loose(work) + '?lettering'), link('元の画面へ戻る',
      single ? routes.image(work, single.number) : routes.review(work)))];
}
