import { referenceSheetPrompt } from './consultation.mjs';
import { protagonists, referenceRoles, workReferenceRoles } from './model.mjs';
import { el, button, labeled, select, note, heading, card, actions, errorBox, message, copyText } from './ui.mjs';

const seriesProtagonists = { ...protagonists, inherit: '未設定' };
const workModes = { none: '使用しない', series: 'シリーズ共通', work: 'セット専用', both: '両方' };
const template = './assets/reference-template.png';

export function referenceSettings(scope, row, commands, series, onChange = () => {}, advancedOpen = false) {
  const isSeries = scope === 'series';
  const standalone = !isSeries && !series.settings.name;
  const getSeries = () => commands.getSeries(isSeries ? row.id : series.id);
  const getWork = () => isSeries ? null : commands.getWork(row.id);
  const result = el('p', { role: 'status' });
  const box = errorBox();
  const mainImage = el('div', { class: 'reference-main-image' });
  const alternate = el('div', { class: 'reference-alternate-image' });
  const hint = note('');
  const preview = el('textarea', { readonly: '', rows: 10 });
  const copyResult = el('p', { role: 'status' });
  const copy = button('参照画像の相談文をコピーする', async () => {
    refreshPrompt();
    if (!await copyText(preview.value, copyResult)) {
      prompt.open = true;
      preview.focus();
      preview.select();
    }
  });
  const prompt = el('details', {}, el('summary', {}, 'コピーする相談文を確認する'), labeled('参照画像の相談文の全文', preview));
  function refreshPrompt() { preview.value = referenceSheetPrompt(getSeries(), getWork()); }
  prompt.addEventListener('toggle', () => { if (prompt.open) refreshPrompt(); });

  let saving = false;
  let removal;
  const urls = new Set();
  function address(target) { return target === 'series' ? getSeries().id : row.id; }
  function savedAt(target) { return commands.referenceImage(target, address(target)); }
  function visibleSlots(work) {
    if (!work || work.referenceMode === 'series') return ['series'];
    return work.referenceMode === 'both' ? ['series', 'works'] : ['works'];
  }
  function draw() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
    const work = getWork();
    const slots = visibleSlots(work);
    mainImage.replaceChildren(...slots.map((target, index) => imageControls(target, slots.length === 2 ? index + 1 : 0)));
    const other = !isSeries && ['series', 'works'].find(target => !slots.includes(target) && (!standalone || savedAt(target)));
    alternate.replaceChildren(...(other ? [imageControls(other, null)] : []));
    hint.textContent = work?.referenceMode === 'none' ? '今は制作に参照画像を使いません。使うときは詳細で変更できます。' : '';
    hint.hidden = !hint.textContent;
    refreshPrompt();
    refreshRemove();
  }
  function imageControls(target, number) {
    const controls = el('section');
    const saved = savedAt(target);
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif' });
    file.disabled = saving;
    if (number) controls.append(el('h3', {}, '参照画像 ' + number));
    if (number === null) controls.append(heading(standalone ? 'もう1枚の参照画像' : target === 'series' ? 'シリーズ共通参照画像' : 'セット専用参照画像'));
    if (saved) {
      const url = commands.previewUrl(saved.original);
      urls.add(url);
      const viewer = el('dialog', { 'aria-label': '参照画像の拡大表示' },
        button('拡大表示を閉じる', () => viewer.close()), el('img', { src: url, alt: '拡大した参照画像' }));
      controls.append(el('img', { class: 'reference-thumbnail', src: url, alt: '登録された参照画像' }),
        button('参照画像を拡大する', () => viewer.showModal()), viewer);
      if (number === null) controls.append(removal === target ? actions(
        note('登録済みの画像を削除します。'), button('参照画像を削除する', () => changeImage(target, null), 'danger'),
        button('削除を取り消す', () => { removal = null; draw(); })) :
        button('参照画像の削除を確認する', () => { removal = target; draw(); }));
    } else controls.append(note('参照画像は登録されていません。'));
    file.addEventListener('change', () => {
      if (!file.files[0]) return;
      if (!isSeries && !standalone && saved && target === 'series' && !confirm('この画像を共有している作品にも差し替えが反映されます。続けますか？')) {
        file.value = '';
        return;
      }
      void changeImage(target, file.files[0]);
    });
    const label = saved ? '差し替える画像を選ぶ' : '登録する画像を選ぶ';
    controls.append(labeled(number ? '参照画像 ' + number + ' — ' + label : label, file));
    return controls;
  }
  async function changeImage(target, file) {
    if (saving) return;
    saving = true;
    for (const input of [...mainImage.querySelectorAll('input'), ...alternate.querySelectorAll('input')]) input.disabled = true;
    for (const field of details.querySelectorAll('select, textarea')) field.disabled = true;
    message(box);
    try {
      await commands.saveReferenceImage(target, address(target), file);
      removal = null;
      result.textContent = file ? '参照画像を保存しました。' : '参照画像を削除しました。';
      onChange();
    } catch (error) { message(box, error); }
    finally {
      saving = false;
      for (const field of details.querySelectorAll('select, textarea')) field.disabled = false;
      if (mainImage.isConnected) draw();
    }
  }
  function update(key, value) {
    if (saving) return;
    try {
      commands.editReferenceSettings(scope, row.id, key, value);
      draw();
      onChange();
      result.textContent = '設定の変更を受け付けました。';
      message(box);
    } catch (error) { message(box, error); }
  }
  function choice(label, key, options, fallback) {
    const control = select(label, key, options, row[key] ?? fallback);
    control.addEventListener('change', event => update(key, event.target.value));
    return control;
  }

  const character = el('textarea', { rows: '4' });
  character.value = row.characterDesign?.text ?? '';
  character.addEventListener('input', () => update('characterDesign', character.value));
  const removePrimary = el('div');
  const details = el('details', { id: 'reference-settings', ...(advancedOpen ? { open: '' } : {}) },
    el('summary', {}, '参照画像の詳細設定'),
    isSeries ? labeled('キャラクター基本設計', character) : null,
    choice(isSeries ? 'シリーズで中心に描くもの' : '作品セットで中心に描くもの', 'protagonist',
      isSeries ? seriesProtagonists : standalone ? { ...protagonists, inherit: '作品の設計に従う' } : protagonists, 'inherit'),
    isSeries ? null : choice('使用する参照画像', 'referenceMode', standalone ? {
      none: workModes.none, work: 'この作品で使う',
      ...(row.referenceMode === 'series' ? { series: '登録済みの参照画像を使う' } : {}),
      ...(row.referenceMode === 'both' ? { both: '登録済みの2枚を使う' } : {})
    } : workModes, 'none'),
    choice('参照画像でそろえるもの', 'referenceRole', isSeries ? { '': '未設定', ...referenceRoles } : standalone ? { ...workReferenceRoles, inherit: '作品の設計に従う' } : workReferenceRoles, isSeries ? '' : 'style'),
    standalone ? null : note('表示中の画像を差し替えると、その画像を共有している作品にも反映されます。'),
    removePrimary, alternate);
  function refreshRemove() {
    const slots = visibleSlots(getWork());
    removePrimary.replaceChildren(...slots.flatMap((target, index) => {
      if (!savedAt(target)) return [];
      const name = '参照画像' + (slots.length === 2 ? ' ' + (index + 1) : '');
      return removal === target ? [
        note(name + 'を削除します。'), button(name + 'を削除する', () => changeImage(target, null), 'danger'),
        button('削除を取り消す', () => { removal = null; refreshRemove(); })
      ] : [button(name + 'の削除を確認する', () => { removal = target; refreshRemove(); })];
    }));
  }
  details.addEventListener('toggle', () => { if (details.open) refreshRemove(); });
  draw();
  const panel = card(heading(isSeries ? '参照画像' : 'この作品の参照画像'), mainImage, hint,
    actions(copy, el('a', { href: template, download: '参照画像の雛形.png', class: 'button' }, '雛形を保存する')),
    note('雛形は必要に応じて、相談文と一緒にChatGPTへ添付できます。'),
    prompt, details, result, box);
  panel.id = 'reference-registration';
  return panel;
}
