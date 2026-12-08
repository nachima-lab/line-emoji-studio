import { protagonists, referenceRoles } from './model.mjs';
import { el, button, labeled, select, note, heading, card, actions, errorBox, message } from './ui.mjs';

const seriesRoles = { style: '画風参照型', character: 'キャラクター参照型' };
const seriesProtagonists = { inherit: '未設定', ...Object.fromEntries(Object.entries(protagonists).filter(([key]) => key !== 'inherit')) };
const workModes = { series: 'シリーズ共通を使う', work: 'セット専用を使う', none: '使わない' };

export function referenceSettings(scope, row, commands, series) {
  const isSeries = scope === 'series';
  const result = el('p', { role: 'status' });
  const box = errorBox();
  function update(key, value) {
    try {
      commands.editReferenceSettings(scope, row.id, key, value);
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
  const viewer = el('dialog', { 'aria-label': '参照シートの拡大表示' });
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
      viewer.append(el('img', { src: url, alt: '拡大した参照シート' }));
      image.append(el('img', { class: 'reference-thumbnail', src: url, alt: '登録された参照シート' }),
        actions(button('参照シートを拡大する', () => viewer.showModal()),
          button('参照シートの削除を確認する', () => { removal = true; display(); }, 'danger')));
    } else {
      image.append(note('参照シートは登録されていません。'));
    }
    if (saved && removal) {
      image.append(note('この参照シートを端末から削除します。'), actions(
        button('参照シートを削除する', event => changeImage(event.currentTarget, null), 'danger'),
        button('削除を取り消す', () => { removal = false; display(); })));
    }
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif' });
    file.addEventListener('change', () => { if (file.files[0]) void changeImage(file, file.files[0]); });
    image.append(labeled(saved ? '差し替える画像を選ぶ' : '登録する画像を選ぶ', file));
  }
  async function changeImage(control, file) {
    for (const field of image.querySelectorAll('button, input')) field.disabled = true;
    message(box);
    result.textContent = file ? '画像を確認して保存しています…' : '参照シートを削除しています…';
    try {
      await commands.saveReferenceImage(scope, row.id, file);
      removal = false;
      result.textContent = file ? '参照シートを保存しました。' : '参照シートを削除しました。';
      if (image.isConnected) display();
    } catch (error) {
      result.textContent = '';
      message(box, error);
      if (control.type === 'file') control.value = '';
      for (const field of image.querySelectorAll('button, input')) field.disabled = false;
    }
  }
  display();
  return card(heading(isSeries ? 'キャラクター・シリーズ参照シート' : '作品セットの主役と参照シート'),
    isSeries ? labeled('キャラクター基本設計', character) : null,
    choice(isSeries ? 'シリーズの基本の主役' : '作品セットの主役', 'protagonist',
      isSeries ? seriesProtagonists : protagonists, '制作時に何を中心に描くかを指定します。' + inherited, 'inherit'),
    isSeries ? null : choice('使う参照シート', 'referenceMode', modes, '制作で参照する画像を作品セットごとに選びます。', 'none'),
    choice(isSeries ? '参照画像の役割' : '参照画像から何をそろえるか', 'referenceRole', isSeries ? seriesRoles : referenceRoles,
      '画風またはキャラクターの特徴をそろえるために使います。', 'style'),
    heading(isSeries ? 'シリーズ共通の参照シート画像' : 'セット専用の参照シート画像'), image, viewer, result, box);
}
