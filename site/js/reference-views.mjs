import { referenceSheetPrompt } from './consultation.mjs';
import { protagonists } from './model.mjs';
import { el, button, labeled, select, note, heading, card, actions, errorBox, message, copyText } from './ui.mjs';

const seriesRoles = { style: '画風をそろえる', character: 'キャラクターの見た目をそろえる' };
const seriesProtagonists = { inherit: '未設定', ...Object.fromEntries(Object.entries(protagonists).filter(([key]) => key !== 'inherit')) };
const workModes = { series: 'シリーズ共通を使う', work: 'セット専用を使う', none: '使わない' };

export function referenceSettings(scope, row, commands, series, onChange = () => {}) {
  const isSeries = scope === 'series';
  const result = el('p', { role: 'status' });
  const box = errorBox();
  function update(key, value) {
    try {
      commands.editReferenceSettings(scope, row.id, key, value);
      onChange();
      result.textContent = '設定の変更を受け付けました。';
      message(box);
    } catch (error) { message(box, error); }
  }
  function choice(label, key, options, help, fallback) {
    const control = select(label, key, options, row[key] ?? fallback);
    control.addEventListener('change', event => update(key, event.target.value));
    return el('div', {}, control, note(help));
  }

  const character = el('textarea', { rows: '4' });
  character.value = row.characterDesign?.text ?? '';
  character.addEventListener('input', () => update('characterDesign', character.value));
  const inherited = !isSeries && row.protagonist === 'inherit' ? 'シリーズの主役は「'
    + (seriesProtagonists[series.protagonist] ?? '未設定') + '」です。' : '';
  const modes = row.referenceMode === 'both' ? { ...workModes, both: 'シリーズとセットの両方（既存設定）' } : workModes;
  const image = el('section');
  const viewer = el('dialog', { 'aria-label': 'お手本画像の拡大表示' });
  viewer.append(button('拡大表示を閉じる', () => viewer.close()));
  let url;
  let removal = false;
  function display() {
    if (url) URL.revokeObjectURL(url);
    viewer.querySelector('img')?.remove();
    image.replaceChildren();
    const saved = commands.referenceImage(scope, row.id);
    if (saved) {
      url = commands.previewUrl(saved.original);
      viewer.append(el('img', { src: url, alt: '拡大したお手本画像' }));
      image.append(el('img', { class: 'reference-thumbnail', src: url, alt: '登録されたお手本画像' }),
        actions(button('お手本画像を拡大する', () => viewer.showModal()),
          button('お手本画像の削除を確認する', () => { removal = true; display(); }, 'danger')));
    } else {
      image.append(note('お手本画像は登録されていません。'));
    }
    if (saved && removal) {
      image.append(note('このお手本画像を端末から削除します。'), actions(
        button('お手本画像を削除する', event => changeImage(event.currentTarget, null), 'danger'),
        button('削除を取り消す', () => { removal = false; display(); })));
    }
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif' });
    file.addEventListener('change', () => { if (file.files[0]) void changeImage(file, file.files[0]); });
    image.append(labeled(saved ? '差し替える画像を選ぶ' : '登録する画像を選ぶ', file));
  }
  async function changeImage(control, file) {
    for (const field of image.querySelectorAll('button, input')) field.disabled = true;
    message(box);
    result.textContent = file ? '画像を確認して保存しています…' : 'お手本画像を削除しています…';
    try {
      await commands.saveReferenceImage(scope, row.id, file);
      removal = false;
      result.textContent = file ? 'お手本画像を保存しました。' : 'お手本画像を削除しました。';
      if (image.isConnected) display();
    } catch (error) {
      result.textContent = '';
      message(box, error);
      if (control.type === 'file') control.value = '';
      for (const field of image.querySelectorAll('button, input')) field.disabled = false;
    }
  }
  display();
  const copyResult = el('p', { role: 'status' });
  const copyFallback = el('textarea', { readonly: '', rows: '6', 'aria-label': '手動コピー用のお手本画像の相談文' });
  copyFallback.hidden = true;
  const copy = button('お手本画像の相談文をコピーする', async () => {
    const latestSeries = commands.getSeries(isSeries ? row.id : series.id);
    const work = isSeries ? null : commands.getWork(row.id);
    const prompt = referenceSheetPrompt(latestSeries, work);
    copyFallback.hidden = await copyText(prompt, copyResult);
    if (!copyFallback.hidden) {
      copyFallback.value = prompt;
      copyFallback.focus();
      copyFallback.select();
    }
  });
  return card(heading(isSeries ? 'キャラクター・シリーズお手本画像' : '作品セットで中心に描くものとお手本画像'),
    isSeries ? labeled('キャラクター基本設計', character) : null,
    choice(isSeries ? 'シリーズで中心に描くもの' : '作品セットで中心に描くもの', 'protagonist',
      isSeries ? seriesProtagonists : protagonists, '制作時に何を中心に描くかを指定します。' + inherited, 'inherit'),
    isSeries ? null : choice('使うお手本画像', 'referenceMode', modes, '制作で参照する画像を作品セットごとに選びます。', 'none'),
    choice('お手本画像でそろえるもの', 'referenceRole', isSeries ? { '': '未設定', ...seriesRoles } : seriesRoles,
      '画風またはキャラクターの特徴をそろえるために使います。', isSeries ? '' : 'style'),
    heading(isSeries ? 'シリーズ共通のお手本画像' : 'セット専用のお手本画像'),
    note('相談文をコピーしてChatGPTに貼り、作った画像を端末に保存して、下の欄から登録します。'),
    copy, copyResult, copyFallback, image, viewer, result, box);
}
