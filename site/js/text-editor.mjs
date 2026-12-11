import { el, heading, note, card, actions, button, labeled, select, errorBox, message } from './ui.mjs';
import { fonts, fontCSS, fetchTextFonts, installTextFonts } from './text-fonts.mjs';
import { createTextPart, presetStyle, recentTextStyle, validColor, validateTextParts } from './text-model.mjs';
import { uuid, requireValue } from './model.mjs';

export function textEditor({ item, readParts, readPresets, readStyle, readColors, rememberColor, commit, draft, savePresets, onSelection, getBox, getStep, dimensions }) {
  const list = el('div');
  const fields = el('div');
  const presets = el('div');
  const error = errorBox();
  const status = el('p', { role: 'status' });
  let selected;
  let selectedPreset;

  const finishText = () => fields.querySelector('textarea')?.blur();
  function selectPart(id) {
    finishText();
    selected = id;
    onSelection(id);
    draw();
  }
  function apply(parts, id = selected, remember = false, redraw = true) {
    try {
      validateTextParts(parts);
      const active = parts.find(part => part.id === id);
      if (!commit(parts, remember && active ? recentTextStyle(active) : undefined)) return false;
      message(error);
      status.textContent = '文字パーツを更新しました。保存状態は画面上部で確認できます。';
      if (redraw) selectPart(id);
      else if (redraw === false) drawList();
      return true;
    } catch (failure) { message(error, failure); }
  }
  const focusText = () => fields.querySelector('textarea')?.focus();
  function add(text = '', style = readStyle(), fromPreset = false) {
    finishText();
    const parts = readParts();
    const previous = parts.at(-1);
    if (!text && previous && !previous.text.trim()) {
      selectPart(previous.id);
      if (fromPreset) edit({ ...presetStyle(style), presetId: style.presetId });
    } else {
      const part = createTextPart(style, text);
      apply([...parts, part], part.id, true);
    }
    if (fromPreset) {
      recordPresetColors(style);
      draw();
    }
    focusText();
  }
  function recordPresetColors(preset) {
    if (preset.outline.enabled) rememberColor(preset.outline.color);
    rememberColor(preset.color);
  }
  function replacements(patch, id = selected) {
    return readParts().map(part => part.id === id ? { ...part, ...(typeof patch === 'function' ? patch(part) : patch) } : part);
  }
  function edit(patch, remember = true, redraw = true) {
    return apply(replacements(patch), selected, remember, redraw);
  }
  function slider(label, value, min, max, step, patch, unit, remember = true) {
    const output = el('output', {}, value + unit);
    const field = el('input', { type: 'range', min, max, step, value });
    const update = () => {
      output.value = field.value + unit;
      field.setAttribute('aria-valuetext', output.value);
    };
    field.setAttribute('aria-valuetext', output.value);
    field.addEventListener('input', () => {
      update();
      draft(replacements(part => patch(field.valueAsNumber, part)), selected);
    });
    field.addEventListener('change', () => {
      update();
      if (!edit(part => patch(field.valueAsNumber, part), remember, null)) draft(null);
    });
    field.addEventListener('pointercancel', () => {
      const stored = readParts().find(part => part.id === selected);
      if (!stored) return;
      draft(null);
      draw();
    });
    return el('div', { class: 'text-slider' }, labeled(label, field), output);
  }
  function pick(label, key, choices, value, accept) {
    const field = select(label, key, choices, value);
    field.addEventListener('change', event => accept(event.target.value));
    return field;
  }
  function color(label, value, applyColor) {
    const accept = color => {
      rememberColor(color);
      if (!applyColor(color)) draw();
    };
    const palette = el('input', { type: 'color', value, onchange: () => accept(palette.value.toUpperCase()) });
    const input = el('input', { value, maxlength: 7, spellcheck: 'false', onchange: () => {
      if (!validColor(input.value)) {
        message(error, new Error('色は #RRGGBB 形式で入力してください。例：#FFFFFF'));
        input.value = value;
      } else accept(input.value.toUpperCase());
    } });
    const swatches = readColors().map(color => button(label + 'に ' + color + ' を使う', () => accept(color)));
    swatches.forEach((swatch, index) => {
      const color = readColors()[index];
      swatch.setAttribute('aria-label', swatch.textContent);
      swatch.textContent = color;
      swatch.style.setProperty('--swatch', color);
    });
    return el('div', {}, el('div', { class: 'text-editor-pair' }, labeled(label + 'のパレット', palette), labeled(label + 'コード', input)),
      swatches.length ? el('div', { class: 'text-swatches', role: 'group', 'aria-label': label + 'で最近使った色' }, ...swatches) : null);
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
    const available = readPresets();
    if (available.length) {
      const selectedRow = available.find(row => row.id === selectedPreset) ?? available[0];
      const picker = select('使うプリセット', 'textPreset', Object.fromEntries(available.map(row => [row.id, row.name])), selectedRow.id);
      picker.addEventListener('change', event => { selectedPreset = event.target.value; drawPresets(part); picker.querySelector('select').blur(); });
      contents.push(picker, actions(
        part ? button('選んだ書式を適用する', () => {
          finishText();
          recordPresetColors(selectedRow);
          if (!edit({ ...presetStyle(selectedRow), presetId: selectedRow.id })) draw();
        }) : null,
        button('この書式で新しい文字を作る', () => add('', { ...readStyle(), ...presetStyle(selectedRow), presetId: selectedRow.id }, true)),
        button('選んだプリセットを削除する', () => {
          if (!confirm('プリセット「' + selectedRow.name + '」を削除しますか？')) return;
          try {
            savePresets(available.filter(row => row.id !== selectedRow.id));
            status.textContent = 'プリセットを削除しました。';
            drawPresets(part);
          } catch (failure) { message(error, failure); }
        })));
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
      finishText();
      const next = [...readParts()];
      const index = next.findIndex(row => row.id === selected);
      const target = index + delta;
      if (target < 0 || target >= next.length) { status.textContent = 'これ以上、重なり順を変更できません。'; return; }
      [next[index], next[target]] = [next[target], next[index]];
      apply(next);
    };
    const index = parts.indexOf(part);
    const previous = button('前のパーツ', () => selectPart(parts[index - 1].id));
    const next = button('次のパーツ', () => selectPart(parts[index + 1].id));
    previous.disabled = index === 0;
    next.disabled = index === parts.length - 1;
    const layers = el('div', { class: 'text-part-actions', role: 'group', 'aria-label': 'パーツの操作' },
      ...(parts.length > 1 ? [button('前面へ移動', () => moveLayer(1)), button('背面へ移動', () => moveLayer(-1))] : []),
      button('複製', () => {
        finishText();
        const latest = readParts().find(row => row.id === part.id);
        const copy = { ...latest, id: uuid(), x: Math.min(2000, latest.x + 4), y: Math.min(2000, latest.y + 4) };
        apply([...readParts(), copy], copy.id);
      }), button('削除', () => {
        finishText();
        const latest = readParts().find(row => row.id === part.id);
        if (!latest.text.trim() || confirm('この文字パーツを削除しますか？')) {
          const remaining = readParts().filter(row => row.id !== part.id);
          apply(remaining, remaining[Math.min(index, remaining.length - 1)]?.id);
        }
      }));
    fields.replaceChildren(...(parts.length > 1 ? [actions(previous, next)] : []), labeled('パーツの文字（入力を確定すると保存）', text),
      pick('フォント', 'textFont', Object.fromEntries(fonts.map(row => [row.id, row.name])), font.id, value => {
        const target = fonts.find(row => row.id === value);
        edit({ fontId: value, weight: target.weights.includes(part.weight) ? part.weight : target.weights[0] });
      }), sample,
      ...(font.weights.length > 1 ? [pick('太さ', 'textWeight', Object.fromEntries(font.weights.map(weight => [weight, String(weight)])), part.weight, weight => edit({ weight: Number(weight) }))] : []),
      el('div', { class: 'text-editor-pair' },
        pick('書く方向', 'textDirection', { horizontal: '横書き', vertical: '縦書き' }, part.direction, direction => edit({ direction })),
        pick('文字の揃え', 'textAlign', part.direction === 'vertical' ? { left: '上', center: '中央', right: '下' }
          : { left: '左', center: '中央', right: '右' }, part.align, align => edit({ align }, false))),
      color('文字色', part.color, value => edit({ color: value })),
      labeled('文字にフチを付ける', outlineOn),
      ...(part.outline.enabled ? [color('フチ色', part.outline.color, value => edit(row => ({ outline: { ...row.outline, color: value } }))),
        slider('フチの太さ（px）', part.outline.width, 0, 10, .1, (width, row) => ({ outline: { ...row.outline, width } }), 'px')] : []),
      slider('文字サイズ（px）', part.size, 8, 160, 1, size => ({ size }), 'px'),
      slider('文字間隔（px）', part.letterSpacing, -10, 40, .5, letterSpacing => ({ letterSpacing }), 'px'),
      slider('行間（倍率）', part.lineHeight, .8, 2.5, .05, lineHeight => ({ lineHeight }), '倍'),
      slider('文字の回転（度）', part.rotation, -180, 180, 1, rotation => ({ rotation }), '°', false),
      button('0度に戻す', () => { if (!edit({ rotation: 0 }, false)) draw(); }),
      note('プレビューをドラッグすると文字が動きます。'),
      actions(...[['上','y',-1], ['下','y',1], ['左','x',-1], ['右','x',1]].map(([label,key,sign]) =>
        button('文字を' + label + 'へ移動', () => edit(row => ({ [key]: row[key] + sign * getStep() }), false))),
      button('文字を提出枠の中央へ移動', center), button('文字の位置をリセット', () => edit({ x: 12, y: 12 }, false))),
      layers);

  }
  const designText = item.textLines?.some(line => line.trim()) ? item.textLines.join('\n') : item.phrase;
  draw();
  return { selectPart, edit, finishText, element: card(heading('文字入れ'),
    actions(button('文字パーツを追加する', () => add()),
      !item.noText && designText?.trim() ? button('個別設計の文言から追加する', () => add(designText.slice(0, 500))) : null),
    list, fields, presets, status, error), refresh: draw };
}
