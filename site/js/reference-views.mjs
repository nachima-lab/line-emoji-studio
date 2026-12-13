import { referenceSheetPrompt, referenceRegistrationInstruction } from './consultation.mjs';
import { routes } from './router.mjs';
import { protagonists, referenceRoles, workReferenceRoles, referenceModes, effectiveReference } from './model.mjs';
import { el, button, labeled, select, note, heading, card, actions, errorBox, message, copyText, link } from './ui.mjs';

const seriesProtagonists = { inherit: '未設定', text: protagonists.text, character: protagonists.character, motif: protagonists.motif };
const workModes = { none: '使用しない', series: 'シリーズ共通', work: 'セット専用', both: '両方' };

export function referenceStatus(series, work, commands) {
  const { protagonist, referenceRole, referenceMode } = effectiveReference(series, work);
  const shared = Boolean(commands.referenceImage('series', series.id));
  const dedicated = Boolean(commands.referenceImage('works', work.id));
  const useShared = ['series', 'both'].includes(referenceMode);
  const useDedicated = ['work', 'both'].includes(referenceMode);
  const state = saved => saved ? '（登録済み）' : '（未登録）';
  const sources = [useShared && 'シリーズ共通' + state(shared), useDedicated && 'セット専用' + state(dedicated)].filter(Boolean);
  const links = [
    useShared ? link('シリーズの参照画像欄へ', routes.seriesReference(series)) : null,
    useDedicated ? link('セット専用参照画像の登録欄へ', routes.workReference(work)) : null
  ];
  const warnings = [
    useShared && !shared ? 'シリーズ共通参照画像は未登録です。' + (dedicated ? 'セット専用には画像が登録されています。' : '') : '',
    useDedicated && !dedicated ? 'セット専用参照画像は未登録です。' + (shared ? 'シリーズ共通には画像が登録されています。' : '') : ''
  ].filter(Boolean);
  const individualWithoutSeries = ((!series.protagonist || series.protagonist === 'inherit') && protagonist.source === 'セットに保存済み')
    || (!series.referenceRole && referenceRole.source === 'セットに保存済み');
  return [
    note('中心に描くもの：' + (protagonists[protagonist.value] ?? '各番号の設計に従う') + '（' + protagonist.source + '）'),
    note('参照画像でそろえるもの：' + referenceRoles[referenceRole.value] + '（' + referenceRole.source + '）'),
    note('使用する参照画像：' + (sources.join('・') || referenceModes.none)),
    individualWithoutSeries ? note('シリーズ共通の設定が空欄でも、このセットの設定で制作できます。') : null,
    ...warnings.map(text => el('p', { class: 'image-warning' }, text)),
    actions(...links, warnings.length ? link('使用する参照画像を変更する', routes.workReferenceSettings(work)) : null)
  ];
}

export function referenceSettings(scope, row, commands, series, onChange = () => {}) {
  const isSeries = scope === 'series';
  const result = el('p', { role: 'status' });
  const box = errorBox();
  function update(key, value) {
    try {
      commands.editReferenceSettings(scope, row.id, key, value);
      refreshUsage();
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
  const usage = note('');
  const copyHint = note('');
  function refreshUsage() {
    const latest = isSeries ? null : commands.getWork(row.id);
    copyHint.textContent = '相談文をChatGPTに貼り付けます。' + referenceRegistrationInstruction(isSeries ? row : series, latest);
    if (isSeries) return;
    usage.textContent = ['work', 'both'].includes(latest.referenceMode)
      ? 'この作品セットだけで使う参照画像です。'
      : 'この作品セットだけの登録欄です。現在の使用設定では使いません。';
  }
  refreshUsage();
  const image = el('section');
  const viewer = el('dialog', { 'aria-label': '参照画像の拡大表示' });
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
      viewer.append(el('img', { src: url, alt: '拡大した参照画像' }));
      image.append(el('img', { class: 'reference-thumbnail', src: url, alt: '登録された参照画像' }),
        actions(button('参照画像を拡大する', () => viewer.showModal()),
          button('参照画像の削除を確認する', () => { removal = true; display(); }, 'danger')));
    } else {
      image.append(note('参照画像は登録されていません。'));
    }
    if (saved && removal) {
      image.append(note('この参照画像を端末から削除します。'), actions(
        button('参照画像を削除する', event => changeImage(event.currentTarget, null), 'danger'),
        button('削除を取り消す', () => { removal = false; display(); })));
    }
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif' });
    file.addEventListener('change', () => { if (file.files[0]) void changeImage(file, file.files[0]); });
    image.append(labeled(saved ? '差し替える画像を選ぶ' : '登録する画像を選ぶ', file));
  }
  async function changeImage(control, file) {
    for (const field of image.querySelectorAll('button, input')) field.disabled = true;
    message(box);
    result.textContent = file ? '画像を確認して保存しています…' : '参照画像を削除しています…';
    try {
      await commands.saveReferenceImage(scope, row.id, file);
      removal = false;
      result.textContent = file ? '参照画像を保存しました。' : '参照画像を削除しました。';
      if (image.isConnected) { display(); onChange(); }
    } catch (error) {
      result.textContent = '';
      message(box, error);
      if (control.type === 'file') control.value = '';
      for (const field of image.querySelectorAll('button, input')) field.disabled = false;
    }
  }
  display();
  const copyResult = el('p', { role: 'status' });
  const copyFallback = el('textarea', { readonly: '', rows: '6', 'aria-label': '手動コピー用の参照画像の相談文' });
  copyFallback.hidden = true;
  const copy = button('参照画像の相談文をコピーする', async () => {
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
  const registration = el('section', { id: 'reference-registration' },
    heading(isSeries ? 'シリーズ共通参照画像' : 'セット専用参照画像'),
    isSeries ? note('同じシリーズの複数セットで共有できます。') : usage,
    image, copy, copyResult, copyFallback,
    copyHint, viewer);
  return card(heading(isSeries ? 'キャラクター・シリーズ参照画像' : '作品セットで中心に描くものと参照画像'),
    isSeries ? labeled('キャラクター基本設計', character) : null,
    choice(isSeries ? 'シリーズで中心に描くもの' : '作品セットで中心に描くもの', 'protagonist',
      isSeries ? seriesProtagonists : protagonists, isSeries ? '未設定でも各番号の設計やセットの設定で制作できます。' : 'シリーズ共通の設定を使うか、このセットの主役を選びます。', 'inherit'),
    isSeries ? null : choice('使用する参照画像', 'referenceMode', workModes, '制作で参照する画像を作品セットごとに選びます。', 'none'),
    choice('参照画像でそろえるもの', 'referenceRole', isSeries ? { '': '未設定', ...referenceRoles } : workReferenceRoles,
      isSeries ? '未設定のまま継承すると画風をそろえます。' : 'シリーズ共通の設定を使うか、このセットでそろえる内容を選びます。', isSeries ? '' : 'style'),
    registration, result, box);
}
