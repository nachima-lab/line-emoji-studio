import { textSides } from './recommendations.mjs';
import { catalog, customFontId, effectiveFont } from './custom-fonts.mjs';
import { el, heading, note, card, actions, button, labeled, select, errorBox, message } from './ui.mjs';
import { fonts, fontCSS, fetchTextFonts, installTextFonts } from './text-fonts.mjs';
import { createTextPart, presetStyle, recentTextStyle, validColor, validateTextParts } from './text-model.mjs';
import { uuid, requireValue } from './model.mjs';

export function textEditor({ item, suggested, readParts, readPresets, readStyle, readColors, rememberColor, readFonts, addFont, removeFont, renameFont, fontInUse, redrawPreview, commit, draft, savePresets, onSelection, getBox, dimensions }) {
  const list = el('div');
  const fields = el('div');
  const panels = new Map([
    ['文字', fields], ['色とフチ', el('div')], ['大きさと位置', el('div')], ['プリセット', el('div')]
  ]);
  const presets = panels.get('プリセット');
  const recall = el('div');
  for (const [name, panel] of panels) {
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', name + 'の操作');
  }
  const groupButtons = actions(...Array.from(panels.keys(), name => button(name, () => openGroup(name))));
  groupButtons.classList.add('text-groups');
  groupButtons.setAttribute('aria-label', '文字入れの操作グループ');
  groupButtons.setAttribute('role', 'group');
  openGroup('文字');
  function openGroup(name) {
    finishText();
    for (const [key, panel] of panels) panel.hidden = key !== name;
    for (const control of groupButtons.children) {
      control.setAttribute('aria-pressed', String(control.textContent === name));
    }
  }
  const error = errorBox();
  const status = el('p', { class: 'text-edit-status', role: 'status' });
  let selected;
  let selectedPreset;

  let presetName = '';
  let renameDraft;
  function finishText() {
    fields.querySelector('textarea')?.blur();
  }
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
      else if (redraw === false) updatePartLabels();
      return true;
    } catch (failure) { message(error, failure); }
  }
  const focusText = () => fields.querySelector('textarea')?.focus();
  function add(text = '', style = readStyle(), fromPreset = false) {
    finishText();
    const parts = readParts();
    const empty = !text && parts.findLast(part => !part.text.trim());
    if (empty) {
      selectPart(empty.id);
      if (fromPreset) edit({ ...presetStyle(style), presetId: style.presetId });
    } else {
      const part = createTextPart(style, text);
      apply([...parts, part], part.id, true);
    }
    if (fromPreset) {
      recordPresetColors(style);
      draw();
    }
    openGroup('文字');
    focusText();
  }
  function recordPresetColors(preset) {
    if (preset.outline.enabled) rememberColor(preset.outline.color, 'outline');
    rememberColor(preset.color, 'text');
  }
  function replacements(patch, id = selected) {
    return readParts().map(part => part.id === id ? { ...part, ...(typeof patch === 'function' ? patch(part) : patch) } : part);
  }
  function edit(patch, remember = true, redraw = true) {
    return apply(replacements(patch), selected, remember, redraw);
  }
  function slider(label, value, min, max, step, patch, unit, remember = true, reset) {
    const output = el('output', {}, value + unit);
    const field = el('input', { type: 'range', min, max, step, value, 'aria-label': label });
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
    return el('div', { class: 'text-slider' },
      el('div', { class: 'text-slider-header' }, el('span', {}, label), output, reset), field);
  }
  function pick(label, key, choices, value, accept) {
    const field = select(label, key, choices, value);
    field.addEventListener('change', event => accept(event.target.value));
    return field;
  }
  function color(label, channel, value, applyColor) {
    const accept = color => {
      rememberColor(color, channel);
      if (!applyColor(color)) draw();
    };
    const palette = el('input', { type: 'color', value, onchange: () => accept(palette.value.toUpperCase()) });
    const input = el('input', { value, maxlength: 7, spellcheck: 'false', onchange: () => {
      if (!validColor(input.value)) {
        message(error, new Error('色は #RRGGBB 形式で入力してください。例：#FFFFFF'));
        input.value = value;
      } else accept(input.value.toUpperCase());
    } });
    const candidates = channel === 'text' ? suggested?.textColors ?? [] : [];
    const recommended = candidates.map(({ name, hex }) => {
      const swatch = button(name, () => accept(hex));
      swatch.title = hex;
      swatch.style.setProperty('--swatch', hex);
      return swatch;
    });
    const swatches = readColors(channel).map(color => button(label + 'に ' + color + ' を使う', () => accept(color)));
    swatches.forEach((swatch, index) => {
      const color = readColors(channel)[index];
      swatch.setAttribute('aria-label', swatch.textContent);
      swatch.textContent = color;
      swatch.style.setProperty('--swatch', color);
    });
    return el('div', {}, el('div', { class: 'text-editor-pair' }, labeled(label + 'のパレット', palette), labeled(label + 'コード', input)),
      recommended.length ? el('div', {}, note('この作品のおすすめ'),
        el('div', { class: 'text-swatches', role: 'group', 'aria-label': label + 'のおすすめ' }, ...recommended)) : null,
      swatches.length ? el('div', {}, note(label + 'で最近使った色'),
        el('div', { class: 'text-swatches', role: 'group', 'aria-label': label + 'で最近使った色' }, ...swatches)) : null);
  }
  function center() {
    const box = getBox(selected);
    if (!box) { message(error, new Error('文字を入力してプレビューが更新されてから中央に移動してください。')); return; }
    edit({ x: (dimensions.width - box.width) / 2, y: (dimensions.height - box.height) / 2 }, false);
  }
  function presetNameFor(value, existing, keepId) {
    const name = value.trim();
    requireValue(name, 'プリセット名を入力してください。');
    requireValue(!existing.some(row => row.id !== keepId && row.name.trim().normalize('NFKC') === name.normalize('NFKC')),
      '同じ名前のプリセットがあります。別の名前を入力してください。');
    return name;
  }
  function persistPresets(rows, text) {
    try {
      savePresets(rows);
      message(error);
      status.textContent = text;
      draw();
    } catch (failure) { message(error, failure); }
  }
  function drawPresets(part) {
    const available = readPresets();
    const selectedRow = available.find(row => row.id === selectedPreset) ?? available[0];
    const contents = [];
    const use = [];
    function picker() {
      const field = select('使うプリセット', 'textPreset', Object.fromEntries(available.map(row => [row.id, row.name])), selectedRow.id);
      field.addEventListener('change', event => { selectedPreset = event.target.value; renameDraft = undefined; drawPresets(part); });
      return field;
    }
    if (part) {
      const name = el('input', { maxlength: 60, value: presetName });
      name.addEventListener('input', () => { presetName = name.value; });
      contents.push(labeled('プリセット名', name), button('この書式をプリセットに保存する', () => {
        try {
          const newName = presetNameFor(name.value, available);
          presetName = '';
          persistPresets([...available, { id: uuid(), name: newName, ...presetStyle(part) }], 'シリーズのプリセットに保存しました。');
        } catch (failure) { message(error, failure); }
      }));
    }
    if (selectedRow) {
      const rename = el('input', { maxlength: 60, value: renameDraft ?? selectedRow.name });
      rename.addEventListener('input', () => { renameDraft = rename.value; });
      contents.push(picker(), labeled('変更後のプリセット名', rename), actions(
        part ? button('選択中のパーツの書式で上書きする', () => {
          if (confirm('プリセット「' + selectedRow.name + '」を選択中のパーツの書式で上書きしますか？')) {
            persistPresets(available.map(row => row.id === selectedRow.id ? { ...row, ...presetStyle(part) } : row), 'プリセットを更新しました。');
          }
        }) : null,
        button('名前を変更する', () => {
          try {
            const name = presetNameFor(rename.value, available, selectedRow.id);
            renameDraft = undefined;
            persistPresets(available.map(row => row.id === selectedRow.id ? { ...row, name } : row), 'プリセット名を変更しました。');
          } catch (failure) { message(error, failure); }
        }),
        button('選んだプリセットを削除する', () => {
          if (confirm('プリセット「' + selectedRow.name + '」を削除しますか？')) {
            renameDraft = undefined;
            persistPresets(available.filter(row => row.id !== selectedRow.id), 'プリセットを削除しました。');
          }
        })));
      use.push(picker(), actions(
        part ? button('選んだ書式を適用する', () => {
          finishText();
          recordPresetColors(selectedRow);
          if (!edit({ ...presetStyle(selectedRow), presetId: selectedRow.id })) draw();
        }) : null,
        button('この書式で新しい文字を作る', () => add('', { ...readStyle(), ...presetStyle(selectedRow), presetId: selectedRow.id }, true))));
    }
    presets.replaceChildren(...contents);
    recall.replaceChildren(...use);
  }
  const fontControls = el('details', {}, el('summary', {}, 'フォントファイルを追加・削除する'));
  const fontFile = el('input', { type: 'file', accept: '.woff2,.woff,.ttf,.otf' });
  const fontName = el('input', { maxlength: 60 });
  const fontWarning = note('');
  const fontList = el('div');
  fontFile.addEventListener('change', () => {
    const file = fontFile.files[0];
    fontName.value = file?.name.replace(/\.[^.]+$/, '').slice(0, 60) ?? '';
    fontWarning.textContent = file?.size > 2 * 1024 * 1024 ? '2MBを超えるフォントです。端末の保存容量とバックアップのサイズが増えます。' : '';
  });
  fontControls.append(note('追加するフォントの利用条件はご自身でご確認ください。'),
    labeled('フォントファイル', fontFile), labeled('フォントの表示名', fontName), fontWarning,
    button('このフォントを追加する', async event => {
      const control = event.currentTarget;
      control.disabled = true;
      try {
        await addFont(fontFile.files[0], fontName.value);
        fontFile.value = fontName.value = fontWarning.textContent = '';
        status.textContent = 'フォントを追加しました。';
        message(error);
        draw();
      } catch (failure) { message(error, failure); }
      finally { control.disabled = false; }
    }), fontList);
  function showFontList(custom) {
    fontList.replaceChildren(...custom.map(font => {
      const name = el('input', { maxlength: 60, value: font.name });
      const rename = button('表示名を変更する', async event => {
        const control = event.currentTarget;
        control.disabled = true;
        try {
          await renameFont(font.id, name.value);
          status.textContent = 'フォントの表示名を変更しました。';
          message(error);
          draw();
        } catch (failure) { message(error, failure); }
        finally { control.disabled = false; }
      });
      return el('section', {}, labeled(font.name + ' の新しい表示名', name),
        actions(rename, button(font.name + ' を削除する', async event => {
          if (fontInUse(font) && !confirm('「' + font.name + '」は作品やプリセットで使用中です。削除すると Noto Sans JP で表示します。削除しますか？')) return;
          const control = event.currentTarget;
          control.disabled = true;
          try {
            await removeFont(font);
            status.textContent = 'フォントを削除しました。使用中の文字は Noto Sans JP で表示します。';
            message(error);
            draw();
            redrawPreview();
          } catch (failure) { message(error, failure); }
          finally { control.disabled = false; }
        })));
    }));
  }
  const partText = part => part.text.trim().replace(/\s+/g, ' ');
  const partLabel = (part, index) => (index + 1) + ' ' + (partText(part) || '（空の文字パーツ）');
  function updatePartLabels() {
    readParts().forEach((part, index) => { list.children[index].firstChild.textContent = partLabel(part, index); });
  }
  function removePart(id) {
    finishText();
    const parts = readParts();
    const index = parts.findIndex(part => part.id === id);
    if (index < 0) return;
    const characters = Array.from(partText(parts[index]));
    const snippet = characters.slice(0, 18).join('') + (characters.length > 18 ? '…' : '');
    if (!confirm('文字パーツ ' + (index + 1) + '「' + (snippet || '空の文字パーツ') + '」を削除しますか？')) return;
    const remaining = parts.filter(part => part.id !== id);
    if (apply(remaining, id === selected ? remaining[0]?.id : selected)) status.textContent = '文字パーツを削除しました。';
  }
  function drawList() {
    list.replaceChildren(...readParts().map((part, i) => {
      const control = button(partLabel(part, i), () => selectPart(part.id));
      control.setAttribute('aria-pressed', String(part.id === selected));
      const remove = button('削除', () => removePart(part.id));
      remove.setAttribute('aria-label', '文字パーツ ' + (i + 1) + ' を削除');
      return el('div', { class: 'text-part-row' }, control, remove);
    }));
  }
  function draw() {
    const parts = readParts();
    const part = parts.find(row => row.id === selected);
    drawList();
    drawPresets(part);
    const custom = readFonts();
    showFontList(custom);
    if (!part) {
      for (const [name, panel] of panels) {
        if (name !== 'プリセット') panel.replaceChildren(note('文字パーツを追加するか、一覧から選んでください。'));
      }
      fields.append(recall, fontControls);
      return;
    }
    const text = el('textarea', { rows: 3 });
    text.value = part.text;
    text.maxLength = 500;
    text.addEventListener('change', () => edit({ text: text.value }, false, false));
    const choices = [...fonts, ...catalog(custom)];
    const recommendedFont = fonts.find(row => row.name === suggested?.font);
    if (recommendedFont) {
      const index = choices.findIndex(row => row.id === recommendedFont.id);
      if (index >= 0) choices.splice(index, 1);
      choices.unshift({ ...recommendedFont, name: 'この作品のおすすめ — ' + recommendedFont.name });
    }
    const missing = customFontId(part.fontId) && !choices.some(row => row.id === part.fontId);
    if (missing) choices.push({ id: part.fontId, name: '削除済みフォント（Noto Sans JPで代替）', weights: [400] });
    const font = choices.find(row => row.id === part.fontId);
    const sample = note('見本　あいう　アイウ　ABC');
    fetchTextFonts([{ ...part, text: sample.textContent }], custom).then(installTextFonts).then(missing => {
      if (sample.isConnected) {
        sample.style.font = fontCSS(effectiveFont(part, custom), 24);
        if (missing.length) sample.textContent += '（代替表示：' + [...new Set(missing)].join('、') + '）';
      }
    }).catch(() => { if (sample.isConnected) sample.textContent += '（代替表示）'; });
    const directionLabels = { horizontal: '横書き', vertical: '縦書き' };
    if (suggested?.direction) directionLabels[suggested.direction] = 'この作品のおすすめ — ' + directionLabels[suggested.direction];
    const sideChoice = suggested?.side && pick('この作品のおすすめ', 'recommendedSide',
      { '': '文字の配置を選ぶ', [suggested.side]: textSides[suggested.side] }, '', side => {
        if (!side) return;
        const box = getBox(selected);
        if (!box) {
          message(error, new Error('文字を入力してプレビューが更新されてから配置してください。'));
          draw();
          return;
        }
        const right = dimensions.width - box.width;
        const bottom = dimensions.height - box.height;
        edit({
          x: side === 'left' ? 10 : side === 'right' ? right - 10 : right / 2,
          y: side === 'top' ? 10 : side === 'bottom' ? bottom - 10 : bottom / 2
        }, false);
      });
    const outlineChoices = suggested?.outlineColors?.length ? el('div', {}, note('この作品のおすすめ'),
      el('div', { class: 'text-swatches', role: 'group', 'aria-label': 'フチ色のおすすめ' },
        suggested.outlineColors.map(({ name, hex }) => {
          const swatch = button(name, () => {
            if (hex) rememberColor(hex, 'outline');
            if (!edit(row => ({ outline: { ...row.outline, enabled: Boolean(hex),
              ...(hex ? { color: hex } : {}) } }))) draw();
          });
          swatch.style.setProperty('--swatch', hex ?? 'transparent');
          if (hex) swatch.title = hex;
          return swatch;
        }))) : null;
    const outlineOn = el('input', { type: 'checkbox', onchange: () => edit({ outline: { ...part.outline, enabled: outlineOn.checked } }) });
    outlineOn.checked = part.outline.enabled;
    const moveLayer = delta => {
      finishText();
      const next = [...readParts()];
      const index = next.findIndex(row => row.id === selected);
      const layer = next[index].layer ?? 'front';
      const candidates = next.map((row, i) => (row.layer ?? 'front') === layer ? i : -1).filter(i => i >= 0);
      const target = candidates[candidates.indexOf(index) + delta];
      if (target === undefined) { status.textContent = 'これ以上、重なり順を変更できません。'; return; }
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
      }), button('削除', () => removePart(part.id)));
    const behind = el('input', { type: 'checkbox', onchange: () => edit({ layer: behind.checked ? 'back' : 'front' }, false) });
    behind.checked = part.layer === 'back';
    fields.replaceChildren(...(parts.length > 1 ? [actions(previous, next)] : []), labeled('パーツの文字（入力を確定すると保存）', text), recall, layers, labeled('画像の背面に置く', behind),
      pick('フォント', 'textFont', Object.fromEntries(choices.map(row => [row.id, row.name])), font.id, value => {
        const target = choices.find(row => row.id === value);
        edit({ fontId: value, weight: target.weights.includes(part.weight) ? part.weight : target.weights[0] });
      }), sample, fontControls,
      ...(font.weights.length > 1 ? [pick('太さ', 'textWeight', Object.fromEntries(font.weights.map(weight => [weight, String(weight)])), part.weight, weight => edit({ weight: Number(weight) }))] : []),
      el('div', { class: 'text-editor-pair' },
        pick('書く方向', 'textDirection', directionLabels, part.direction, direction => edit({ direction })),
        pick('文字の揃え', 'textAlign', part.direction === 'vertical' ? { left: '上', center: '中央', right: '下' }
          : { left: '左', center: '中央', right: '右' }, part.align, align => edit({ align }, false))));
    panels.get('色とフチ').replaceChildren(color('文字色', 'text', part.color, value => edit({ color: value })),
      outlineChoices || null, labeled('文字にフチを付ける', outlineOn),
      ...(part.outline.enabled ? [color('フチ色', 'outline', part.outline.color, value => edit(row => ({ outline: { ...row.outline, color: value } }))),
        slider('フチの太さ（px）', part.outline.width, 0, 10, .1, (width, row) => ({ outline: { ...row.outline, width } }), 'px')] : []));
    panels.get('大きさと位置').replaceChildren(...(sideChoice ? [sideChoice] : []), slider('文字サイズ（px）', part.size, 8, 160, 1, size => ({ size }), 'px'),
      slider('文字間隔（px）', part.letterSpacing, -10, 40, .5, letterSpacing => ({ letterSpacing }), 'px'),
      slider('行間（倍率）', part.lineHeight, .8, 2.5, .05, lineHeight => ({ lineHeight }), '倍'),
      slider('文字の回転（度）', part.rotation, -180, 180, 1, rotation => ({ rotation }), '°', false,
        button('0度に戻す', () => { if (!edit({ rotation: 0 }, false)) draw(); })),
      actions(button('文字を提出枠の中央へ移動', center), button('最初の位置に戻す', () => edit({ x: 12, y: 12 }, false))));

  }
  const designText = item.textLines?.some(line => line.trim()) ? item.textLines.join('\n') : item.phrase;
  const offerDesignText = item.textMode ? item.textMode !== 'none' : !item.noText;
  draw();
  return { selectPart, edit, finishText, groupButtons, element: card(heading('文字入れ'),
    actions(button('文字パーツを追加する', () => add()),
      offerDesignText && designText?.trim() ? button('個別設計の文言から追加する', () => add(designText.slice(0, 500))) : null),
    list, status, ...panels.values(), error), refresh: draw };
}
