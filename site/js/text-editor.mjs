import { el, heading, note, card, actions, button, labeled, select, errorBox, message } from './ui.mjs';
import { fonts, fontCSS, fetchTextFonts, installTextFonts } from './text-fonts.mjs';
import { createTextPart, presetStyle, recentTextStyle, validColor, validateTextParts } from './text-model.mjs';
import { uuid, requireValue } from './model.mjs';

export function textEditor({ item, readParts, readPresets, readStyle, commit, savePresets, onSelection, getBox, getStep, dimensions }) {
  const list = el('div');
  const fields = el('div');
  const presets = el('div');
  const error = errorBox();
  const status = el('p', { role: 'status' });
  let selected;

  function selectPart(id) {
    selected = id;
    onSelection(id);
    draw();
  }
  function apply(parts, id = selected, remember = false, redraw = true) {
    try {
      validateTextParts(parts);
      const active = parts.find(part => part.id === id);
      if (!commit(parts, remember && active ? recentTextStyle(active) : undefined)) return;
      message(error);
      status.textContent = '文字パーツを更新しました。保存状態は画面上部で確認できます。';
      if (redraw) selectPart(id);
      else drawList();
    } catch (failure) { message(error, failure); }
  }
  const add = (text = '', style = readStyle()) => {
    const part = createTextPart(style, text);
    apply([...readParts(), part], part.id, true);
  };
  function edit(patch, remember = true, redraw = true) {
    apply(readParts().map(part => part.id === selected ? { ...part, ...patch } : part), selected, remember, redraw);
  }
  function numeric(label, value, min, max, step, accept) {
    const field = el('input', { type: 'number', min, max, step, value, onchange: () => {
      const number = field.valueAsNumber;
      if (!Number.isFinite(number) || number < min || number > max) {
        message(error, new Error(label + 'は ' + min + '〜' + max + ' の範囲で入力してください。'));
        field.value = value;
      } else if (value !== number) accept(number);
    } });
    return labeled(label, field);
  }
  function pick(label, key, choices, value, accept) {
    const field = select(label, key, choices, value);
    field.addEventListener('change', event => accept(event.target.value));
    return field;
  }
  function color(label, value, accept) {
    const palette = el('input', { type: 'color', value, onchange: () => accept(palette.value.toUpperCase()) });
    const input = el('input', { value, maxlength: 7, spellcheck: 'false', onchange: () => {
      if (!validColor(input.value)) {
        message(error, new Error('色は #RRGGBB 形式で入力してください。例：#FFFFFF'));
        input.value = value;
      } else accept(input.value.toUpperCase());
    } });
    return el('div', { class: 'text-editor-pair' }, labeled(label + 'のパレット', palette), labeled(label + 'コード', input));
  }
  function center() {
    const box = getBox(selected);
    if (!box) { message(error, new Error('文字を入力してプレビューが更新されてから中央に移動してください。')); return; }
    edit({ x: (dimensions.width - box.width) / 2, y: (dimensions.height - box.height) / 2 }, false);
  }
  function drawPresets(part) {
    const contents = [heading('シリーズの文字プリセット')];
    if (part) {
      const name = el('input', { maxlength: 60 });
      contents.push(labeled('プリセット名', name), button('この書式をプリセットに保存する', () => {
        try {
          requireValue(name.value.trim(), 'プリセット名を入力してください。');
          savePresets([...readPresets(), { id: uuid(), name: name.value.trim(), ...presetStyle(part) }]);
          message(error);
          status.textContent = 'シリーズのプリセットに保存しました。';
          draw();
        } catch (failure) { message(error, failure); }
      }));
    }
    for (const preset of readPresets()) {
      contents.push(el('section', {}, el('strong', {}, preset.name), actions(
        part ? button(preset.name + ' を選択中のパーツに適用する', () => edit({ ...presetStyle(preset), presetId: preset.id })) : null,
        button(preset.name + ' で新しいパーツを追加する', () => add('', { ...readStyle(), ...presetStyle(preset), presetId: preset.id })),
        button(preset.name + ' を削除する', () => {
          if (!confirm('プリセット「' + preset.name + '」を削除しますか？')) return;
          try {
            savePresets(readPresets().filter(row => row.id !== preset.id));
            status.textContent = 'プリセットを削除しました。';
            draw();
          } catch (failure) { message(error, failure); }
        }))));
    }
    presets.replaceChildren(...contents);
  }
  function drawList() {
    list.replaceChildren(actions(...readParts().map((row, i) => {
      const control = button((i + 1) + ' ' + (row.text.trim().slice(0, 18) || '（空の文字パーツ）'), () => selectPart(row.id));
      control.setAttribute('aria-pressed', String(row.id === selected));
      return control;
    })));
  }
  function draw() {
    const parts = readParts();
    const part = parts.find(row => row.id === selected);
    drawList();
    drawPresets(part);
    if (!part) { fields.replaceChildren(); return; }
    const text = el('textarea', { rows: 3 });
    text.value = part.text;
    text.maxLength = 500;
    text.addEventListener('change', () => edit({ text: text.value }, false, false));
    const font = fonts.find(row => row.id === part.fontId) ?? fonts.find(row => row.id === 'noto');
    const sample = note('見本　あいう ありがとう ABC');
    fetchTextFonts([{ ...part, text: sample.textContent }]).then(installTextFonts).then(missing => {
      if (sample.isConnected) {
        sample.style.font = fontCSS(part, 24);
        if (missing.length) sample.textContent += '（代替表示：' + [...new Set(missing)].join('、') + '）';
      }
    }).catch(() => { if (sample.isConnected) sample.textContent += '（代替表示）'; });
    const outlineOn = el('input', { type: 'checkbox', onchange: () => edit({ outline: { ...part.outline, enabled: outlineOn.checked } }) });
    outlineOn.checked = part.outline.enabled;
    const moveLayer = delta => {
      const next = [...readParts()];
      const index = next.findIndex(row => row.id === selected);
      const target = index + delta;
      if (target < 0 || target >= next.length) { status.textContent = 'これ以上、重なり順を変更できません。'; return; }
      [next[index], next[target]] = [next[target], next[index]];
      apply(next);
    };
    fields.replaceChildren(labeled('パーツの文字（入力を確定すると保存）', text),
      pick('フォント', 'textFont', Object.fromEntries(fonts.map(row => [row.id, row.name])), font.id, value => {
        const target = fonts.find(row => row.id === value);
        edit({ fontId: value, weight: target.weights.includes(part.weight) ? part.weight : target.weights[0] });
      }), sample,
      pick('太さ', 'textWeight', Object.fromEntries(font.weights.map(weight => [weight, String(weight)])), part.weight, weight => edit({ weight: Number(weight) })),
      color('文字色', part.color, value => edit({ color: value })),
      labeled('文字にフチを付ける', outlineOn),
      ...(part.outline.enabled ? [color('フチ色', part.outline.color, value => edit({ outline: { ...part.outline, color: value } })),
        numeric('フチの太さ（px）', part.outline.width, 0, 30, .1, width => edit({ outline: { ...part.outline, width } }))] : []),
      el('div', { class: 'text-editor-pair' },
        numeric('文字サイズ（px）', part.size, 4, 300, 1, size => edit({ size })),
        numeric('文字間隔（px）', part.letterSpacing, -20, 80, .1, letterSpacing => edit({ letterSpacing })),
        numeric('行間（倍率）', part.lineHeight, .5, 4, .05, lineHeight => edit({ lineHeight }))),
      el('div', { class: 'text-editor-pair' },
        pick('書く方向', 'textDirection', { horizontal: '横書き', vertical: '縦書き' }, part.direction, direction => edit({ direction })),
        pick('文字の揃え', 'textAlign', part.direction === 'vertical' ? { left: '上', center: '中央', right: '下' }
          : { left: '左', center: '中央', right: '右' }, part.align, align => edit({ align }, false))),
      actions(...[['上','y',-1], ['下','y',1], ['左','x',-1], ['右','x',1]].map(([label,key,sign]) =>
        button('文字を' + label + 'へ移動', () => edit({ [key]: part[key] + sign * getStep() }, false))),
      button('文字を提出枠の中央へ移動', center), button('文字の位置をリセット', () => edit({ x: 12, y: 12 }, false))),
      actions(button('パーツを前面へ移動', () => moveLayer(1)), button('パーツを背面へ移動', () => moveLayer(-1)),
        button('パーツを複製する', () => {
          const copy = { ...part, id: uuid(), x: part.x + 4, y: part.y + 4 };
          apply([...parts, copy], copy.id);
        }), button('パーツを削除する', () => {
          if (confirm('この文字パーツを削除しますか？')) {
            const next = parts.filter(row => row.id !== part.id);
            apply(next, next.at(-1)?.id);
          }
        })));
  }
  const designText = item.textLines?.some(line => line.trim()) ? item.textLines.join('\n') : item.phrase;
  draw();
  return { element: card(heading('文字入れ'), note('文字を重ねる順番は一覧の左から右です。移動の刻みは画像調整と共通です。'),
    actions(button('文字パーツを追加する', () => add()),
      !item.noText && designText?.trim() ? button('個別設計の文言から追加する', () => add(designText.slice(0, 500))) : null),
    list, fields, presets, status, error), refresh: draw };
}
