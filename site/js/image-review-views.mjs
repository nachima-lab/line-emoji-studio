import { recommendations } from './recommendations.mjs';
import { adjustmentHistory } from './adjustment-history.mjs';
import { effectiveFont } from './custom-fonts.mjs';
import { textPreview } from './text-preview.mjs';
import { fetchTextFonts, installTextFonts } from './text-fonts.mjs';
import { textEditor } from './text-editor.mjs';
import { letteringHint, letteringLabel } from './lettering-view.mjs';
import { letteringMark, specs, transparencyModeFor } from './model.mjs';
import { clampScale, imageGesture, movePosition } from './image-gesture.mjs';
import { recropTool, eraserTool } from './image-edit-tools.mjs';
import { consultationBox, revisionPrompt } from './consultation.mjs';
import { savedRemakeBatches, ungroupedFixNumbers, batchKey, remakeBatch, renderSettings, canSelectForOK, canBatchApprove, destinations, canPlaceImage, placementPatch, defaultFrame, imageCounts, imagePrompt, reviewLabels, settingsFor, initialPosition, automaticShrink, canShrinkImage, hasOutputEdge, validCompositionScale, reviseFrame, reviewImage } from './production.mjs';
import { cropWithin, moveCropEdge, placement } from './image-pixels.mjs';
import { routes } from './router.mjs';
import { promptBox, sheetView } from './production-views.mjs';
import { imageProcessor } from './image-client.mjs';
import { el, link, title, heading, note, card, actions, button, labeled, errorBox, message, primary, select } from './ui.mjs';

function judgment(result, duplicate = [], quiet = false) {
  if (!result) return note('画像を判定しています…');
  if (result.error) return el('p', { class: 'error' }, '判定できません — ' + result.error);
  const warnings = [...(result.warnings ?? [])];
  if (result.format !== 'PNG') warnings.push('形式がPNGではありません。');
  if (!result.transparent) warnings.push('透過がありません。');
  if (duplicate.length) warnings.push('重複 — ' + duplicate.join('、') + ' と同じ出力');
  return warnings.length ? el('ul', { class: 'judgment' }, warnings.map(text => el('li', quiet ? {} : { class: 'image-warning' }, text))) : null;
}

const rounded = value => Math.round(value * 100) / 100;
const sourceKey = ({ crop, transparent, threshold, strokes, keepLayout }) => JSON.stringify([crop, transparent, threshold, strokes, keepLayout]);

function marginGuide({ maxWidth, maxHeight, marginPx }) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'image-margin-guide');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 ' + maxWidth + ' ' + maxHeight);
  for (const tone of ['light', 'dark']) {
    const line = document.createElementNS(ns, 'rect');
    for (const [key, value] of Object.entries({ x: marginPx, y: marginPx,
      width: maxWidth - 2 * marginPx, height: maxHeight - 2 * marginPx,
      'vector-effect': 'non-scaling-stroke', class: tone })) line.setAttribute(key, value);
    svg.append(line);
  }
  return svg;
}

export function imageEditor(series, work, item, commands, runtime) {
  const source = commands.getImage(item.imageId);
  const result = el('p', { role: 'status' });
  const progress = el('p', { role: 'status' });
  const box = errorBox();
  const numbers = el('p', {});
  const checks = el('div');
  const image = el('img', { alt: '提出画像のプレビュー', draggable: 'false' });
  const art = el('img', { alt: '', draggable: 'false' });
  const motionLayer = el('div', { class: 'image-motion', hidden: '', 'aria-hidden': 'true' }, art);
  const stamp = work.type === 'sticker';
  const spec = specs[work.type];
  const guide = stamp ? marginGuide(spec) : null;
  const visibleBox = el('span', { class: 'visible-image-bounds', 'aria-hidden': 'true', hidden: '' });
  const showBounds = el('input', { type: 'checkbox', onchange: event => {
    visibleBox.hidden = !event.target.checked || !preview;
  } });
  const targetEdge = stamp ? select('端寄せの基準', 'targetEdge', { guide: '余白ガイド（内側10px）', frame: '提出枠の端' }, 'guide') : null;
  const motionBehind = el('img', { class: 'image-motion-behind', alt: '', 'aria-hidden': 'true', hidden: '' });
  const motionText = el('img', { class: 'image-motion-text', alt: '', 'aria-hidden': 'true', hidden: '' });
  const textBox = el('span', { class: 'text-part-box', 'aria-hidden': 'true', hidden: '' });
  let selectedTextPart;
  let tab = 'image';
  const liveCanvas = el('canvas', { class: 'text-live-preview', hidden: '', 'aria-hidden': 'true' });
  const plane = el('div', { class: 'image-gesture-plane image-checker' }, image, motionBehind, motionLayer, motionText, liveCanvas, guide, visibleBox, textBox);
  const surface = el('div', { class: 'image-preview' }, plane);
  const hideText = el('input', { type: 'checkbox', onchange: () => refreshTextVisibility() });
  function refreshTextVisibility() {
    const hidden = tab === 'image' && hideText.checked;
    plane.classList.toggle('hide-lettering', hidden);
    if (hidden) live.showArtwork();
    else live.restore();
  }
  const edgeStatus = el('p', { class: 'image-edge-warning', role: 'status', hidden: '' });
  const options = select('プレビュー背景', 'imageBackground', { checker: '市松模様', white: '白', black: '黒', chat: 'トーク風' }, 'checker');
  const size = select('表示サイズ', 'imageSize', { real: '実寸', small: '縮小' }, matchMedia('(max-width: 600px)').matches ? 'small' : 'real');
  function applySize(value) {
    plane.classList.toggle('image-small', value === 'small');
    image.classList.toggle('image-small', value === 'small');
  }
  applySize(size.querySelector('select').value);
  let sequence = 0;
  let previewTimer;
  let preview;
  let measuredSource;
  let previewUrl;
  let motionUrl;
  let motionTextUrl;
  let motionBehindUrl;
  let persistAssessment = false;
  const history = adjustmentHistory();
  const current = () => commands.getWork(work.id).designs.find(row => row.number === item.number);
  function change(patch, { remember = true, saveAssessment = true, textStyle } = {}) {
    const before = settingsFor(current());
    if (remember && ['x', 'y', 'scale', 'edgePlacement', 'compositionScale'].some(key =>
      Object.hasOwn(patch, key) && patch[key] !== before[key])) {
      patch = { ...patch, manualPosition: patch.x === 0 && patch.y === 0 && patch.scale === 1 ? false : true,
        artworkPlacement: null };
    }
    const after = { ...before, ...patch };
    if (Object.keys(patch).every(key => JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null))) return false;
    try {
      if (Object.keys(patch).length === 1 && Object.hasOwn(patch, 'textParts')) {
        commands.changeTextParts(work.id, item.number, patch.textParts, textStyle);
      } else commands.changeFrames(work.id, [item.number], () => patch, patch.threshold);
      if (remember) history.record(before, after);
      result.textContent = '調整を反映しました。画面上部で保存状態を確認できます。';
      updateAdjustmentControls();
      persistAssessment = saveAssessment;
      preview = null;
      clearTimeout(previewTimer);
      void schedule();
      return true;
    } catch (error) { message(box, error); return false; }
  }
  function drawTextBox(area = preview?.textBoxes?.find(box => box.id === selectedTextPart)) {
    textBox.hidden = tab !== 'text' || !area;
    if (textBox.hidden) return;
    const width = spec.width ?? spec.maxWidth, height = spec.height ?? spec.maxHeight;
    const scale = preview?.frame.compositionScale ?? 1;
    const inset = (1 - scale) / 2;
    for (const [key, value] of Object.entries({ left: area.x / width * scale + inset, top: area.y / height * scale + inset,
      width: area.width / width * scale, height: area.height / height * scale })) textBox.style[key] = value * 100 + '%';
    textBox.style.transform = 'rotate(' + area.rotation + 'deg)';
  }
  const stopMotion = imageGesture(plane, image, motionLayer, art, work.type, () =>
    tab === 'image' && preview && { frame: preview.frame, sourceSize: preview.sourceSize, settings: settingsFor(current()) },
    patch => change(patch, { saveAssessment: false }), () => tab === 'image');
  const live = textPreview(plane, liveCanvas, {
    enabled: () => tab === 'text',
    read: () => preview && { ...preview, parts: settingsFor(current()).textParts ?? [] },
    selection: () => selectedTextPart,
    select: id => lettering.selectPart(id),
    move: patch => lettering.edit(patch, false, null),
    effectivePart: part => effectiveFont(part, commands.getFonts(series.id)),
    showBox: drawTextBox
  });
  function measuredFrame(settings) {
    if (measuredSource?.key === sourceKey(settings)) return placement(work.type, measuredSource.size, settings);
    result.textContent = 'プレビューが更新されてから移動してください。';
    return null;
  }
  function adjust(key, delta) {
    const settings = settingsFor(current());
    if (key === 'scale') {
      if (!change({ scale: clampScale(settings.scale + delta) })) result.textContent = '倍率の調整範囲は0.2〜3倍です。';
      return;
    }
    if (!stamp) { change({ [key]: rounded(settings[key] + delta) }); return; }
    const frame = measuredFrame(settings);
    if (!frame) return;
    const patch = movePosition(work.type, frame, settings, key === 'x' ? delta : 0, key === 'y' ? delta : 0);
    if (!change(patch)) result.textContent = '提出枠の限界です。反対方向へ移動できます。';
  }
  function snap(edge) {
    const settings = settingsFor(current());
    const frame = measuredFrame(settings);
    if (!frame) return;
    const inset = targetEdge?.querySelector('select').value === 'guide' ? frame.margin : 0;
    const horizontal = edge === 'left' || edge === 'right';
    const delta = edge === 'left' || edge === 'top' ? inset : -inset;
    const center = horizontal ? (frame.width - frame.w) / 2 : (frame.height - frame.h) / 2;
    const patch = { [horizontal ? 'x' : 'y']: (frame.travel[edge] + delta - center) / frame.fit };
    if (stamp) {
      const other = horizontal ? 'y' : 'x';
      patch[other] = (frame[other] - (horizontal ? (frame.height - frame.h) / 2 : (frame.width - frame.w) / 2)) / frame.fit;
      patch.edgePlacement = true;
    }
    if (!change(patch)) result.textContent = 'すでに指定の端にあります。';
  }
  const warningDetails = el('details', { hidden: '' }, el('summary', {}, '確認済みの注意点'));
  const warningNotes = el('div');
  warningDetails.append(warningNotes);
  function updateWarnings() {
    if (!preview) return;
    const assessed = preview.result;
    const quiet = current().imageReview === 'ok';
    const edgeWarnings = assessed.warnings.filter(text => /^提出枠|^提出画像の端|^絵が10px/.test(text));
    edgeStatus.textContent = edgeWarnings.join(' ');
    edgeStatus.hidden = quiet || !edgeWarnings.length;
    const otherWarnings = assessed.warnings.filter(text => !edgeWarnings.includes(text));
    const warnings = judgment(quiet ? assessed : { ...assessed, warnings: otherWarnings }, [], quiet);
    checks.replaceChildren(...(!quiet && warnings ? [warnings] : []));
    warningDetails.hidden = !quiet || !warnings;
    warningNotes.replaceChildren(...(quiet && warnings ? [warnings] : []));
  }
  async function schedule(immediate = false) {
    const token = ++sequence;
    runtime.cancel();
    progress.textContent = '提出画像を更新しています…';
    message(box);
    if (!immediate) { previewTimer = setTimeout(() => { if (token === sequence && surface.isConnected) void schedule(true); }, 110); return; }
    try {
      if (!source?.original) throw new Error('原画が見つかりません。画像制作から差し替えてください。');
      const settings = settingsFor(current());
      const textFonts = settings.textParts?.some(part => part.text)
        ? fetchTextFonts(settings.textParts, commands.getFonts(series.id)).then(installTextFonts) : Promise.resolve();
      const rendered = await runtime.run({ blob: source.original, type: work.type, settings: renderSettings(work, settings), interactive: true },
        text => { if (token === sequence) progress.textContent = text; });
      const [, base] = await Promise.all([textFonts, rendered.textBase?.arrayBuffer()]);
      if (token !== sequence || !surface.isConnected) return;
      const newUrl = runtime.url(rendered.png);
      const newMotionUrl = runtime.url(rendered.motionImage);
      const newBehindUrl = rendered.motionBehind ? runtime.url(rendered.motionBehind) : null;
      const newTextUrl = rendered.motionText ? runtime.url(rendered.motionText) : null;
      try {
        // Decode before replacing the transient drag layer to avoid a return jump.
        await Promise.all([newUrl, newMotionUrl, newTextUrl, newBehindUrl].filter(Boolean).map(async url => {
          const loaded = new Image();
          loaded.src = url;
          await loaded.decode();
        }));
      } catch (error) {
        runtime.release(newUrl);
        runtime.release(newMotionUrl);
        if (newTextUrl) runtime.release(newTextUrl);
        if (newBehindUrl) runtime.release(newBehindUrl);
        throw error;
      }
      if (token !== sequence || !surface.isConnected) {
        runtime.release(newUrl);
        runtime.release(newMotionUrl);
        if (newTextUrl) runtime.release(newTextUrl);
        if (newBehindUrl) runtime.release(newBehindUrl);
        return;
      }
      if (previewUrl) runtime.release(previewUrl);
      if (motionUrl) runtime.release(motionUrl);
      previewUrl = newUrl;
      motionUrl = newMotionUrl;
      if (motionTextUrl) runtime.release(motionTextUrl);
      motionTextUrl = newTextUrl;
      if (motionBehindUrl) runtime.release(motionBehindUrl);
      motionBehindUrl = newBehindUrl;
      motionBehind.hidden = !motionBehindUrl;
      if (motionBehindUrl) motionBehind.src = motionBehindUrl;
      else motionBehind.removeAttribute('src');
      motionText.hidden = !motionTextUrl;
      if (motionTextUrl) motionText.src = motionTextUrl;
      else motionText.removeAttribute('src');
      image.src = previewUrl;
      art.src = motionUrl;
      const { frame, crop } = rendered;
      const sizeNote = frame.width + '×' + frame.height + 'px';
      const compositionScale = frame.compositionScale ?? 1;
      const inset = (1 - compositionScale) / 2;
      plane.style.setProperty('--composition-scale', compositionScale);
      numbers.textContent = (compositionScale !== 1 ? '画像全体 ' + rounded(compositionScale * 100) + '%・' : '')
        + '倍率 ' + settings.scale.toFixed(2) + '倍・提出上の位置 X ' + rounded(frame.x) + 'px / Y ' + rounded(frame.y)
        + 'px・サイズ ' + rounded(frame.w) + '×' + rounded(frame.h) + 'px（提出枠 ' + sizeNote + '）'
        + '・原画換算 X ' + rounded(settings.x) + 'px / Y ' + rounded(settings.y) + 'px'
        + '・原画切り出し ' + crop.x + ', ' + crop.y + ' / ' + crop.w + '×' + crop.h + 'px';
      plane.style.setProperty('--png-width', frame.width + 'px');
      plane.style.setProperty('--png-aspect', frame.width + ' / ' + frame.height);
      plane.style.setProperty('--preview-ratio', frame.width / frame.height);
      for (const [key, value] of Object.entries({ left: frame.x / frame.width, top: frame.y / frame.height,
        width: frame.w / frame.width, height: frame.h / frame.height })) art.style[key] = value * 100 + '%';
      const { x, y, w, h } = frame.visible;
      for (const [key, value] of Object.entries({ left: x / frame.width * compositionScale + inset, top: y / frame.height * compositionScale + inset,
        width: w / frame.width * compositionScale, height: h / frame.height * compositionScale })) visibleBox.style[key] = value * 100 + '%';
      visibleBox.hidden = tab !== 'image' || !showBounds.checked || rendered.result.blank;
      stopMotion();
      preview = rendered;
      live.load(frame, base);
      refreshTextVisibility();
      drawTextBox();
      measuredSource = { key: sourceKey(settings), size: rendered.sourceSize };
      if (persistAssessment) {
        commands.saveImageResults(work.id, [{ number: item.number, result: rendered.result }]);
        persistAssessment = false;
      }
      const proposed = rendered.result.suggestedThreshold;
      suggestion.hidden = proposed == null || proposed >= settings.threshold;
      suggestion.textContent = '背景から推定したしきい値 ' + proposed + ' を試す';
      updateWarnings();
      progress.textContent = '提出画像のプレビューを更新しました。';
      if (rendered.result.blank) progress.textContent += ' 空白の画像はOKにできません。';
      controls();
    } catch (error) {
      if (token !== sequence || !surface.isConnected) return;
      stopMotion();
      live.restore();
      textBox.hidden = true;
      edgeStatus.hidden = true;
      image.removeAttribute('src');
      checks.replaceChildren(judgment({ error: error.message }));
      progress.textContent = '';
      message(box, error);
      controls();
    }
  }
  options.addEventListener('change', event => {
    plane.classList.remove('image-checker', 'image-white', 'image-black', 'image-chat');
    plane.classList.add('image-' + event.target.value);
  });
  size.addEventListener('change', event => applySize(event.target.value));
  image.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    adjust('scale', event.deltaY > 0 ? -.05 : .05);
  }, { passive: false });

  function cropChange(direction) {
    const old = settingsFor(current()).crop;
    const maxW = preview?.width ?? source?.metadata.width;
    const maxH = preview?.height ?? source?.metadata.height;
    if (!maxW || !maxH) { result.textContent = '原画を読み込んでから切り出しを変更してください。'; return; }
    const currentCrop = old ?? cropWithin(null, maxW, maxH);
    const shifts = { left: [-4, 0], right: [4, 0], up: [0, -4], down: [0, 4], in: [4, 4], out: [-4, -4] };
    if (Array.isArray(direction)) {
      const crop = moveCropEdge(currentCrop, ...direction, maxW, maxH);
      if (!change({ crop })) result.textContent = 'この辺はこれ以上動かせません。';
      return;
    }
    const [dx, dy] = shifts[direction];
    const resize = direction === 'in' || direction === 'out';
    const w = resize ? Math.max(1, Math.min(maxW, currentCrop.w - 2 * dx)) : currentCrop.w;
    const h = resize ? Math.max(1, Math.min(maxH, currentCrop.h - 2 * dy)) : currentCrop.h;
    const x = Math.min(maxW - w, Math.max(0, currentCrop.x + dx));
    const y = Math.min(maxH - h, Math.max(0, currentCrop.y + dy));
    const crop = { x, y, w, h };
    if (Object.keys(crop).every(key => crop[key] === currentCrop[key])) {
      result.textContent = '切り出し枠は原画の端に達しています。枠を狭めると移動できます。';
      return;
    }
    change({ crop });
  }
  const suggestion = button('', () => {
    const value = preview?.result.suggestedThreshold;
    if (value == null) return;
    threshold.value = value;
    change({ threshold: value });
  });
  suggestion.hidden = true;
  const threshold = el('input', { type: 'number', min: '128', max: '255', inputmode: 'numeric', onchange: event => {
    const value = event.target.valueAsNumber;
    if (!Number.isInteger(value) || value < 128 || value > 255) {
      event.target.value = settingsFor(current()).threshold;
      message(box, new Error('透過のしきい値は128〜255の整数で指定してください。'));
    } else change({ threshold: value });
  } });
  threshold.value = settingsFor(item).threshold;
  const transparencyMode = transparencyModeFor(work);
  const keyed = transparencyMode === 'color-key' && work.backgroundColor;
  const transparent = el('input', { type: 'checkbox', onchange: event => change({ transparent: event.target.checked }) });
  transparent.checked = settingsFor(item).transparent;
  const reviewResult = el('div');
  const reviewState = note('');
  const memo = el('textarea', { rows: '2' });
  memo.value = item.imageProduction?.fixMemo ?? '';
  const memoKey = 'image-fix:' + work.id + ':' + item.number;
  memo.value = commands.getDraft(memoKey) || memo.value;
  memo.addEventListener('input', () => commands.setDraft(memoKey, memo.value));
  const neighbors = work.designs.filter(row => row.imageId).map(row => row.number).sort();
  const position = neighbors.indexOf(item.number);
  let navigating = false;
  function navigate(number) {
    return button(number < item.number ? '前へ（' + number + '）' : '次へ（' + number + '）', async () => {
      if (navigating) return;
      navigating = true;
      try {
        if (!await commands.flushEdits()) throw new Error('保存に失敗しました。上部の「保存を再試行する」を押してから、もう一度移動してください。');
        location.hash = routes.image(work, number);
      } catch (error) { message(box, error); }
      finally { navigating = false; }
    });
  }
  const step = select('移動の刻み', 'moveStep', { 4: '細かく（4px）', 16: '大きく（16px）' }, 4);
  async function saveTool(patch) {
    await commands.commitImageEdit(work.id, item.number, row => reviseFrame(row, patch));
    updateAdjustmentControls();
    result.textContent = '画像の調整を保存しました。';
    preview = null;
    persistAssessment = true;
    clearTimeout(previewTimer);
    void schedule(true);
  }
  const sheetSource = (item.imageProduction?.input ?? item.imageProduction?.origin) === 'sheet';
  const recrop = sheetSource && item.imageProduction?.sourceCrop && source?.original
    ? recropTool(source, item.imageProduction.sourceCrop, crop => saveTool({ crop })) : null;
  const eraser = source?.original ? eraserTool(source, () => settingsFor(current()), strokes => saveTool({ strokes })) : null;
  const consultation = el('details', {}, el('summary', {}, '個別設計を見直す'));
  const prompt = el('div');
  consultation.append(prompt, link('この番号の更新JSONを取り込む', routes.import(work) + '?number=' + item.number));
  consultation.addEventListener('toggle', () => {
    if (consultation.open) {
      const latest = commands.getWork(work.id);
      const assessed = preview?.result ?? current().imageProduction?.result;
      const duplicates = assessed?.hash ? latest.designs.filter(row => row.number !== item.number
        && row.imageProduction?.result?.hash === assessed.hash).map(row => row.number) : [];
      prompt.replaceChildren(consultationBox('個別設計の相談文', revisionPrompt(commands.getSeries(series.id), latest, current(),
        { ...assessed, duplicates })));
    }
  });
  function controls() {
    const status = current().imageReview ?? 'pending';
    reviewState.textContent = '確認状態 — ' + (reviewLabels[status] ?? '未確認');
    async function mark(to, event) {
      const control = event.currentTarget;
      control.disabled = true;
      try {
        const assessed = preview?.result;
        if (to === 'ok' && !assessed) throw new Error('先に提出画像のプレビューを確認してください。');
        await commands.commitImageEdit(work.id, item.number, row => reviewImage(row, to, assessed, false, to === 'fix' ? memo.value : undefined));
        if (to === 'fix') commands.setDraft(memoKey, '');
        result.textContent = item.number + ' を' + reviewLabels[to] + 'にしました。';
        updateWarnings();
        controls();
      } catch (error) { message(box, error); }
      finally { control.disabled = false; }
    }
    reviewResult.replaceChildren(reviewState, labeled('要修正メモ（任意）', memo),
      actions(button('この画像をOKにする', event => mark('ok', event)), button('この画像を要修正にする', event => mark('fix', event))));
  }
  const resetPosition = button('最初の位置に戻す', () => {
    change({ x: 0, y: 0, scale: 1, compositionScale: 1, edgePlacement: null });
  });
  function historyControls() {
    const back = button('一つ戻る', () => step('back'));
    const forward = button('一つ進む', () => step('forward'));
    const counts = note('');
    function step(direction) {
      lettering.finishText();
      if (history.step(direction, patch => change(patch, { remember: false }))) lettering.refresh();
      updateAdjustmentControls();
    }
    return { back, forward, counts };
  }
  const imageHistory = historyControls();
  const textHistory = historyControls();
  function updateAdjustmentControls() {
    resetPosition.disabled = initialPosition(current()) && (settingsFor(current()).compositionScale ?? 1) === 1;
    for (const { back, forward, counts } of [imageHistory, textHistory]) {
      back.disabled = !history.backCount;
      forward.disabled = !history.forwardCount;
      counts.textContent = (history.backCount ? '戻る ' + history.backCount + '件' : '戻れる操作はありません')
        + '／' + (history.forwardCount ? '進む ' + history.forwardCount + '件' : '進める操作はありません');
    }
    reviewState.textContent = '確認状態 — ' + (reviewLabels[current().imageReview ?? 'pending'] ?? '未確認');
  }
  updateAdjustmentControls();
  controls();
  queueMicrotask(() => { if (surface.isConnected) void schedule(true); });
  const lettering = textEditor({
    item, suggested: recommendations(work.textRecommendations), readParts: () => settingsFor(current()).textParts ?? [],
    readPresets: () => commands.getSeries(series.id).textPresets ?? [],
    readStyle: () => commands.getWork(work.id).lastTextStyle,
    readColors: channel => commands.getSeries(series.id)[channel === 'outline' ? 'recentOutlineColors' : 'recentTextColors'] ?? [],
    rememberColor: (color, channel) => commands.rememberTextColor(series.id, color, channel),
    readFonts: () => commands.getFonts(series.id),
    addFont: (file, name) => commands.addFont(series.id, file, name),
    removeFont: commands.removeFont,
    renameFont: commands.renameFont,
    fontInUse: font => commands.fontInUse(series.id, font.fontId),
    redrawPreview: () => schedule(),
    draft: live.draft,
    commit: (textParts, style) => change({ textParts }, { textStyle: style }),
    savePresets: presets => commands.saveTextPresets(series.id, presets),
    onSelection: id => { selectedTextPart = id; drawTextBox(); },
    getBox: id => preview?.textBoxes?.find(box => box.id === id),
    dimensions: { width: spec.width ?? spec.maxWidth, height: spec.height ?? spec.maxHeight }
  });
  const cropControls = el('details', {}, el('summary', {}, '原画の切り出し枠を調整'),
    note('絵の端が切れているときや、隣の絵が少し入ったときに、原画から使う範囲をここで微調整します。普段の位置や大きさは、上の「提出画像の位置と大きさ」で調整できます。'),
    note('枠は原画の中で4pxずつ動かしたり、広げたり狭めたりできます。シートから大きく切り直すときは「元のシートから切り出し直す」を使います。'),
    actions(...[['枠を上へ', 'up'], ['枠を左へ', 'left'], ['枠を右へ', 'right'], ['枠を下へ', 'down'], ['枠を狭める', 'in'], ['枠を広げる', 'out']]
      .map(([label, direction]) => button(label, () => cropChange(direction)))),
    actions(...[['下端を上げる','bottom',-4], ['下端を下げる','bottom',4], ['上端を下げる','top',4], ['上端を上げる','top',-4],
      ['左端を右へ','left',4], ['左端を左へ','left',-4], ['右端を左へ','right',-4], ['右端を右へ','right',4]]
      .map(([label, edge, delta]) => button(label, () => cropChange([edge, delta])))),
    button('切り出し枠を取込時に戻す', () => change({ crop: item.imageProduction?.sourceCrop ?? null })));
  const imagePanel = el('div', { id: 'image-adjust-panel', role: 'tabpanel', 'aria-labelledby': 'image-adjust-tab' },
      card(heading('提出画像の位置と大きさ'),
        step,
        actions(...[['上に移動', '↑', 'y', -4], ['左に移動', '←', 'x', -4], ['右に移動', '→', 'x', 4], ['下に移動', '↓', 'y', 4],
          ['倍率を下げる', '倍率を下げる', 'scale', -.05], ['倍率を上げる', '倍率を上げる', 'scale', .05]].map(([label, display, key, delta]) => {
          const control = button(display, () => adjust(key, key === 'scale' ? delta : Math.sign(delta) * Number(step.querySelector('select').value)));
          if (display !== label) control.setAttribute('aria-label', label);
          return control;
        })),
        targetEdge,
        actions(...[['左端','left'], ['右端','right'], ['上端','top'], ['下端','bottom']].map(([label, edge]) =>
          button(label + 'に寄せる', () => snap(edge)))),
        labeled('動かせる範囲の目安を表示する', showBounds),
        note('移動が止まる位置の目安です。普段は表示しなくて大丈夫です。'),
        labeled('文字を隠す', hideText),
        actions(resetPosition, button('中央に戻す', () => change({ x: 0, y: 0 })), imageHistory.back, imageHistory.forward), imageHistory.counts),
    card(cropControls), el('details', {}, el('summary', {}, '詳しい数値を見る'), numbers),
    actions(recrop ? button('元のシートから切り出し直す', recrop.open) : null,
      eraser ? button('不要な映り込みを消す', eraser.open) : null),
    el('details', {}, el('summary', {}, keyed ? '指定背景色の透過設定' : '白背景の透過設定'), note(keyed
      ? work.backgroundColor.name + 'に近い色を消します。しきい値を下げると対象の色の範囲が広がります。'
      : transparencyMode === 'edge-white'
        ? '端からつながる白だけを消し、濃い輪郭の内側の白は残します。'
        : '縁とつながった白を消します。低いしきい値ほど白に近くない部分も消えます。'),
      labeled(keyed ? '指定背景色を透過する' : '白背景を透過する', transparent),
      labeled(keyed ? '透過のしきい値（128〜255）' : '白を消すしきい値（128〜255）', threshold),
      note('この作品で最後に設定した値は、次に取り込む画像の初期値になります。推定値はボタンを押したときだけ使います。'), suggestion,
      button('透過を初期値でやり直す', () => {
        transparent.checked = true;
        threshold.value = defaultFrame.threshold;
        change({ transparent: true, threshold: defaultFrame.threshold });
      })),
    button('元の状態に戻す', () => {
      if (!confirm('位置・倍率・切り出し枠・消しゴムの作業と透過設定を初期状態に戻しますか？')) return;
      transparent.checked = true;
      threshold.value = defaultFrame.threshold;
      change({ ...defaultFrame, compositionScale: 1, edgePlacement: null, strokes: [], crop: item.imageProduction?.sourceCrop ?? null });
    }, 'danger'));
  const textPanel = el('div', { id: 'text-adjust-panel', role: 'tabpanel', 'aria-labelledby': 'text-adjust-tab', hidden: '' },
    actions(textHistory.back, textHistory.forward), textHistory.counts, lettering.element);
  const tabButtons = ['画像調整', '文字入れ'].map((label, index) => {
    const mode = index ? 'text' : 'image';
    const control = button(label, () => activateTab(mode));
    control.id = mode + '-adjust-tab';
    control.setAttribute('role', 'tab');
    control.setAttribute('aria-controls', mode + '-adjust-panel');
    control.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
      activateTab(target ? 'text' : 'image');
      tabButtons[target].focus();
    });
    return control;
  });
  function activateTab(mode) {
    lettering.finishText();
    tab = mode;
    imagePanel.hidden = mode !== 'image';
    textPanel.hidden = mode !== 'text';
    lettering.groupButtons.hidden = mode !== 'text';
    stopMotion();
    refreshTextVisibility();
    visibleBox.hidden = mode !== 'image' || !showBounds.checked || !preview || preview.result.blank;
    drawTextBox();
    tabButtons.forEach((control, index) => {
      const active = index === Number(mode === 'text');
      control.setAttribute('aria-selected', String(active));
      control.tabIndex = active ? 0 : -1;
    });
  }
  activateTab('image');
  const dockControls = el('div', { id: 'image-dock-controls' },
    el('div', { class: 'image-layout image-adjust-display' }, options, size),
    el('small', {}, 'プレビュー背景は提出画像には入りません。'),
    el('div', { class: 'actions edit-tabs', role: 'tablist', 'aria-label': '編集する対象' }, ...tabButtons),
    lettering.groupButtons);
  const dockLabel = el('span');
  const fold = button('▲', () => setCollapsed(!dockControls.hidden));
  fold.setAttribute('aria-controls', dockControls.id);
  function setCollapsed(collapsed) {
    const group = lettering.groupButtons.querySelector('[aria-pressed="true"]')?.textContent;
    dockLabel.textContent = tab === 'text' ? '文字入れ' + (group ? '・' + group : '') : '画像調整';
    dockLabel.hidden = !collapsed;
    dockControls.hidden = collapsed;
    fold.textContent = collapsed ? '▼' : '▲';
    fold.setAttribute('aria-expanded', String(!collapsed));
    fold.setAttribute('aria-label', collapsed ? 'プレビューの操作欄を開く' : 'プレビューの操作欄を畳む');
  }
  setCollapsed(false);
  const dock = el('div', { class: 'image-adjust-dock' },
    el('figure', { class: 'image-adjust-preview' }, surface, edgeStatus), dockControls,
    el('div', { class: 'image-dock-bar' }, dockLabel, fold));
  const scroller = el('div', { class: 'image-adjust-scroll', tabindex: '0', role: 'region', 'aria-label': '画像の調整操作' },
    title(item.number + ' の画像を調整'), note('提出画像を見ながら調整します。原画は保持され、調整は自動保存されます。'),
    actions(position > 0 ? navigate(neighbors[position - 1]) : null, position < neighbors.length - 1 ? navigate(neighbors[position + 1]) : null),
    imagePanel, textPanel, result, progress, box, checks, warningDetails,
    recrop?.dialog, eraser?.dialog,
    actions(link('この画像を保存する', routes.lettering(work, item.number), 'button')),
    consultation,
    card(heading('画像の確認'), button('画像のチェックをやり直す', () => { persistAssessment = true; void schedule(true); }),
      note('チェックに失敗したときや、表示が古いときに押してください。'), reviewResult,
      link('画像確認に戻る', routes.review(work), primary)));
  return [el('div', { class: 'image-adjust-workspace' }, dock, scroller)];
}

export function reviewView(series, work, commands, runtime, simulation = false) {
  const result = el('p', { role: 'status' });
  const progress = el('p', { role: 'status' });
  const box = errorBox();
  const counts = el('p', {});
  const reviewCounts = el('p', { role: 'status' });
  const selectionPanel = el('section');
  const backgrounds = { checker: '市松模様', white: '白', gray: 'グレー', black: '黒' };
  const selectedBackground = Object.hasOwn(backgrounds, work.reviewBackground) ? work.reviewBackground : 'checker';
  const images = el('div', { class: 'review-grid', 'data-review-background': selectedBackground });
  const background = select('プレビュー背景', 'reviewBackground', backgrounds, selectedBackground);
  background.addEventListener('change', event => {
    try {
      commands.saveReviewBackground(work.id, event.target.value);
      images.dataset.reviewBackground = event.target.value;
      message(box);
    } catch (error) {
      event.target.value = images.dataset.reviewBackground;
      message(box, error);
    }
  });
  const onlyFix = el('input', { type: 'checkbox', onchange: () => draw() });
  const remake = el('div');
  const savedRemakes = el('details', {}, el('summary', {}, '作り直しのまとまり'));
  const remakeLinks = actions();
  savedRemakes.append(remakeLinks);
  const sheetDialog = el('dialog', { class: 'image-tool', 'aria-label': '生成したシートを取り込む' });
  sheetDialog.addEventListener('cancel', event => event.preventDefault());
  const records = new Map();
  const selected = new Set();
  let selecting = false;
  let running = false;
  const workNow = () => commands.getWork(work.id);
  function updateCounts() {
    const stats = imageCounts(workNow());
    counts.textContent = '画像 ' + stats.registered + '/' + work.count + '・OK ' + stats.ok + '/' + work.count;
    const fix = workNow().designs.filter(item => item.imageId && item.imageReview === 'fix').length;
    reviewCounts.textContent = 'OK ' + stats.ok + '件／要修正 ' + fix + '件／未確認 ' + (stats.registered - stats.ok - fix) + '件';
  }
  function duplicates(number, output) {
    const hash = output?.result?.hash;
    return hash ? [...records].filter(([key, record]) => key !== number && record.output?.result?.hash === hash).map(([key]) => key) : [];
  }
  function withDuplicates(number) {
    const output = records.get(number)?.output;
    return output?.result ? { ...output.result, duplicates: duplicates(number, output) } : undefined;
  }
  function stateChange(numbers, to, manual = false) {
    try {
      commands.recordReviews(work.id, numbers.map(number => ({ number, result: withDuplicates(number) })), to, manual);
      result.textContent = numbers.length + '件を' + reviewLabels[to] + 'にしました。';
      message(box);
      draw();
    } catch (error) { message(box, error); }
  }
  function draw() {
    updateCounts();
    const rows = [...workNow().designs].sort((a,b) => a.number.localeCompare(b.number)).filter(item => !onlyFix.checked || item.imageReview === 'fix');
    images.replaceChildren(...(rows.length ? [] : [note('要修正の画像はありません。')]), ...rows.map(item => {
      const number = item.number;
      const state = records.get(number);
      const output = state?.output;
      const assessed = output?.result;
      const input = el('input', { type: 'checkbox', onchange: event => {
        if (event.target.checked) selected.add(number);
        else selected.delete(number);
        drawSelection();
      } });
      input.checked = selected.has(number);
      const source = commands.getImage(item.imageId);
      const broken = !!assessed?.error;
      const ok = button('OKにする', () => stateChange([number], 'ok'));
      ok.disabled = !assessed || broken || assessed.blank;
      const quiet = item.imageReview === 'ok';
      const warnings = judgment(assessed, duplicates(number, output), quiet);
      return card(el('h2', {}, number + letteringMark(item) + (item.phrase ? '　' + item.phrase : '')),
        el('p', { class: quiet ? 'image-success' : 'muted' },
          item.imageId ? '確認状態 — ' + (reviewLabels[item.imageReview] ?? '未確認') : '画像未登録' + (item.complete ? '' : '・設計未完成')),
        selecting && (canSelectForOK(item) || item.imageId && item.imageReview === 'fix') ? labeled(number + ' を選ぶ', input) : null,
        state?.url ? el('img', { class: 'image-checker review-output', alt: number + ' の提出画像', src: state.url,
          width: assessed.width, height: assessed.height }) : null,
        item.imageId && warnings ? el('details', !quiet && (broken || assessed?.blank || assessed?.edge || assessed?.boundary) ? { open: '' } : {},
          el('summary', {}, '判定結果と理由'), warnings) : null,
        item.imageId ? actions(link('この画像を調整', routes.image(work, number)), ok,
          button('要修正にする', () => stateChange([number], 'fix'))) : null,
        item.imageId && ok.disabled ? note(broken ? '自動判定に失敗しました。再試行または目視確認を選べます。'
          : assessed?.blank ? '空白の画像はOKにできません。' : '判定後にOKを選べます。') : null,
        broken ? actions(button('この画像のチェックをやり直す', () => scan([number], true)), button('目視確認へ切り替える', () => {
          const panel = images.querySelector('[data-manual="' + number + '"]');
          panel.hidden = false;
          if (source?.original && !panel.querySelector('img')) {
            panel.prepend(el('img', { class: 'image-thumb image-checker', alt: '目視確認用の原画', src: runtime.url(source.original) }));
          }
          result.textContent = number + ' の目視確認を開きました。';
        })) : null,
        broken ? note('チェックに失敗したときや、表示が古いときに押してください。') : null,
        broken ? el('section', { hidden: '', 'data-manual': number },
          note('提出画像を判定できません。原画を見て確認できた場合だけOKにしてください。'),
          button('目視で確認した画像をOKにする', () => stateChange([number], 'ok', true))) : null,
        item.imageProduction?.reviewHistory?.length ? el('details', {}, el('summary', {}, '画像の確認履歴'),
          el('ul', {}, item.imageProduction.reviewHistory.map(entry => el('li', {},
            new Date(entry.at).toLocaleString('ja-JP') + ' — ' + (reviewLabels[entry.from] ?? entry.from) + ' → ' + reviewLabels[entry.to] + '・' + entry.reason)))) : null);
    }));
    drawSelection();
    drawRemakeHistory();
  }

  function drawSelection() {
    selectionPanel.replaceChildren();
    if (!selecting) return;
    const pending = workNow().designs.filter(canSelectForOK).map(item => item.number);
    const fixes = workNow().designs.filter(item => item.imageId && item.imageReview === 'fix').map(item => item.number);
    for (const number of selected) if (!pending.includes(number) && !fixes.includes(number)) selected.delete(number);
    const marked = [...selected];
    const approvable = marked.filter(number => pending.includes(number));
    const enabled = approvable.length > 0;
    const canOK = canBatchApprove(approvable.map(number => records.get(number)?.output?.result));
    const inside = button('選んだ画像を少し内側に収める', async () => {
      try {
        commands.changeFrames(work.id, approvable, item => ({ scale: Math.max(.2, rounded(settingsFor(item).scale * .9)),
          manualPosition: !canPlaceImage(item), x: Math.round(settingsFor(item).x * .8), y: Math.round(settingsFor(item).y * .8) }));
        result.textContent = approvable.length + '件を内側に収め、未確認に戻しました。';
        await scan(approvable, true);
      } catch (error) { message(box, error); }
    });
    const ok = button('選んだ画像をOKにする', () => stateChange(approvable, 'ok'));
    const fix = button('選んだ画像を要修正にする', () => stateChange(approvable, 'fix'));
    const prompt = button('選んだ画像の作り直し指示を作る', () => makePrompt(marked));
    inside.disabled = !enabled || running;
    ok.disabled = running || !canOK;
    fix.disabled = !enabled;
    prompt.disabled = !marked.length;
    selectionPanel.append(card(heading('選ぶ'), note(marked.length + '件を選択中。番号のチェック欄でも選べます。'),
      actions(button(pending.length > 0 && pending.every(number => selected.has(number)) ? '全部解除' : '全部選択', () => {
        const all = pending.length > 0 && pending.every(number => selected.has(number));
        selected.clear();
        if (!all) {
          onlyFix.checked = false;
          for (const number of pending) selected.add(number);
        }
        draw();
      }), button('端に触れている画像だけ選ぶ', () => {
        selected.clear();
        for (const number of pending) {
          const assessed = records.get(number)?.output?.result;
          if (assessed?.edge || assessed?.boundary) selected.add(number);
        }
        result.textContent = selected.size + '件を選びました。';
        draw();
      })),
      heading('一括配置'), note('選択に関係なく、登録画像全体が対象です。調整済みの画像は初期設定で除きます。'),
      destinationField,
      heading('直す'), note(enabled ? '選んだ画像だけに適用します。空白・未判定の画像が含まれる場合は一括OKにできません。'
        : '一括操作を使うには画像を1件以上選んでください。'), actions(inside, ok, fix),
      heading('指示を作る'), note('選んだ番号だけを独立した作り直しのまとまりにします。'), prompt));
  }

  function drawRemakeHistory() {
    const batches = savedRemakeBatches(workNow());
    savedRemakes.hidden = !batches.length;
    remakeLinks.replaceChildren(...batches.map(batch => button(batch.numbers.join('・'), () => showRemake(batch))));
  }

  function openRemakeSheet(batch) {
    const processor = imageProcessor();
    const urls = new Set();
    const clearUrls = () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
    const close = () => {
      processor.cancel();
      clearUrls();
      sheetDialog.close();
      sheetDialog.replaceChildren();
    };
    const sheetRuntime = { ...processor, clearUrls,
      url(blob) { const url = URL.createObjectURL(blob); urls.add(url); return url; },
      release(url) { URL.revokeObjectURL(url); urls.delete(url); } };
    sheetDialog.replaceChildren(...sheetView(workNow(), commands, sheetRuntime, null, batchKey(batch), {
      onCancel: close,
      onRegistered(numbers) {
        close();
        onlyFix.checked = false;
        for (const number of numbers) {
          const prior = records.get(number);
          if (prior?.url) runtime.release(prior.url);
          records.delete(number);
          selected.delete(number);
        }
        result.textContent = numbers.join('・') + ' を差し替え、未確認に戻しました。';
        draw();
        void scan(numbers);
      }
    }));
    sheetDialog.showModal();
  }

  function makePrompt(numbers) {
    if (!numbers.length) {
      if (!savedRemakes.hidden) {
        savedRemakes.open = true;
        savedRemakes.scrollIntoView({ block: 'nearest' });
        result.textContent = '新しい要修正の番号はありません。保存したまとまりを選べます。';
      } else message(box, new Error('作り直す番号がありません。要修正にするか番号を選んでください。'));
      return;
    }
    const batch = remakeBatch(numbers);
    try { commands.rememberRemakeBatch(work.id, batch); }
    catch (error) { message(box, error); return; }
    drawRemakeHistory();
    showRemake(batch);
    result.textContent = batch.numbers.length + '件の作り直し指示を表示しました。';
  }

  function showRemake(batch) {
    const observed = workNow();
    const withResults = { ...observed, designs: observed.designs.map(item =>
      ({ ...item, imageProduction: { ...item.imageProduction,
        result: records.get(item.number)?.output?.result ?? item.imageProduction?.result } })) };
    remake.replaceChildren(promptBox(imagePrompt(series, withResults, batch.numbers, batch, true),
      '作り直し指示 — ' + batch.numbers.join('、'), '作り直し指示をコピー'),
      button('生成したシートを取り込む', () => {
        if (running) { message(box, new Error('画像の判定が終わってから取り込んでください。')); return; }
        openRemakeSheet(batch);
      }, 'primary'));
    remake.scrollIntoView({ block: 'nearest' });
  }

  async function scan(numbers, persist = false) {
    if (running) { result.textContent = '進行中の判定が終わってから再試行してください。'; return; }
    running = true;
    const failures = [];
    for (const [index, number] of numbers.entries()) {
      if (!images.isConnected) return;
      const item = workNow().designs.find(row => row.number === number);
      if (!item?.imageId) continue;
      const prior = records.get(number);
      if (prior?.url) runtime.release(prior.url);
      records.delete(number);
      progress.textContent = index + 1 + '/' + numbers.length + '件を判定中 — ' + number;
      try {
        const image = commands.getImage(item.imageId);
        const blob = simulation ? new Blob(['invalid'], { type: 'image/png' }) : image?.original;
        simulation = false;
        if (!blob) throw new Error('画像の参照先に原画が見つかりません。');
        const output = await runtime.run({ blob, type: work.type, settings: renderSettings(workNow(), settingsFor(item)) },
          text => { progress.textContent = index + 1 + '/' + numbers.length + '件 ' + number + ' — ' + text; });
        if (!images.isConnected) return;
        records.set(number, { output, url: runtime.url(output.png) });
      } catch (error) {
        if (!images.isConnected) return;
        failures.push(number);
        records.set(number, { output: { result: { error: error.message } } });
      }
      draw();
    }
    running = false;
    if (persist) {
      try { commands.saveImageResults(work.id, numbers.map(number => ({ number, result: withDuplicates(number) }))); }
      catch (error) { message(box, error); }
    }
    progress.textContent = numbers.length + '件の判定が完了しました。' + (failures.length ? '判定できなかった番号 — ' + failures.join('、') : '');
    draw();
  }

  const scaleInput = el('input', { type: 'number', min: '1.01', max: '3', step: '.01', value: '1.10', inputmode: 'decimal' });
  const reductionMode = select('縮小の方法', 'reductionMode', { auto: '端の警告が出た画像を自動で縮小', fixed: '同じ割合で縮小' }, 'auto');
  const percent = el('input', { type: 'number', min: '20', max: '99', step: '1', value: '95', inputmode: 'numeric' });
  const fixedInput = labeled('縮小後の大きさ（%）', percent);
  const scaleReport = el('p', { role: 'status' });
  const scaleGrid = el('div', { class: 'review-grid' });
  const batchTitle = heading('');
  const batchHelp = note('');
  const batchDialog = el('dialog', { class: 'image-tool' });
  const batchUrls = [];
  let previewGeneration = 0;
  let batchTargets;
  let shrinking = false;
  let destination = '';
  const destinationField = select('配置先を選んでプレビュー', 'destination', { '': '配置先を選択', ...destinations }, '');
  destinationField.addEventListener('change', event => {
    const value = event.target.value;
    event.target.value = '';
    if (value) openBatch(false, value);
  });
  const includeAdjusted = el('input', { type: 'checkbox', onchange: () => void previewBatch() });
  const adjustedField = labeled('倍率・位置を調整済みの画像も含める', includeAdjusted);
  const batchVerb = () => destination ? destinations[destination] + 'に配置' : shrinking ? '縮小' : '拡大';
  function clearBatch() {
    previewGeneration++;
    for (const url of batchUrls.splice(0)) runtime.release(url);
    scaleGrid.replaceChildren();
    confirmation.disabled = true;
    batchTargets = null;
  }
  batchDialog.addEventListener('close', clearBatch);
  const isAutomatic = () => reductionMode.querySelector('select').value === 'auto';
  function updateBatchInputs() {
    fixedInput.hidden = !shrinking || isAutomatic();
    clearBatch();
    scaleReport.textContent = '変更後のプレビューを作り直してください。';
  }
  for (const field of [scaleInput, reductionMode, percent]) field.addEventListener('input', updateBatchInputs);
  const eligibleForBatch = row => destination ? canPlaceImage(row, includeAdjusted.checked) : shrinking ? canShrinkImage(row) : initialPosition(row) && (settingsFor(row).compositionScale ?? 1) === 1;
  const confirmation = button('', async () => {
    if (!batchTargets || running) return;
    const eligible = workNow().designs.filter(row => batchTargets.has(row.number) && batchTargets.get(row.number).row === row
      && eligibleForBatch(row)).map(row => row.number);
    if (eligible.length !== batchTargets.size) {
      clearBatch();
      scaleReport.textContent = '対象画像が変更されました。プレビューを作り直してください。';
      return;
    }
    const verb = batchVerb();
    try {
      commands.changeFrames(work.id, eligible, row => batchTargets.get(row.number).patch);
      batchDialog.close();
      result.textContent = eligible.length + '件を' + verb + 'し、未確認に戻しました。';
      await scan(eligible, true);
      if (verb === '縮小') {
        const remaining = eligible.filter(number => hasOutputEdge(withDuplicates(number))).length;
        const failed = eligible.filter(number => !withDuplicates(number) || withDuplicates(number).error).length;
        result.textContent = eligible.length + '件を縮小しました。'
          + (failed ? failed + '件の判定を確認できませんでした。' : '')
          + (remaining ? remaining + '件に端の警告があります。' : failed ? '' : '縮小した画像に端の警告はありません。');
      }
    } catch (error) { message(box, error); }
  }, 'primary');

  async function previewBatch() {
    clearBatch();
    const token = previewGeneration;
    const automatic = shrinking && isAutomatic();
    const factor = shrinking ? percent.valueAsNumber / 100 : scaleInput.valueAsNumber;
    const valid = shrinking ? validCompositionScale(factor) && factor < 1 : factor >= 1.01 && factor <= 3;
    if (!destination && !automatic && !valid) {
      scaleReport.textContent = shrinking ? '20〜99%の値を入力してください。' : '1.01〜3倍の倍率を入力してください。';
      return;
    }
    const rows = workNow().designs.filter(item => item.imageId);
    const targets = new Map();
    const type = work.type;
    const active = () => batchDialog.open && token === previewGeneration;
    for (const [index, row] of rows.entries()) {
      if (!active()) return;
      const previous = records.get(row.number)?.output;
      const eligible = eligibleForBatch(row);
      const adjustment = eligible && !destination ? (automatic ? automaticShrink(type, previous?.result) : factor) : null;
      let label = '出力の端に警告がある画像のみ対象';
      if (!eligible) {
        label = shrinking && (row.imageReview ?? 'pending') !== 'pending' ? '確認状態が未確認ではないため対象外' : '調整済み・対象外';
      } else if (destination) {
        label = batchVerb() + (canPlaceImage(row) ? '' : '（調整済みを含む）');
      } else if (adjustment != null) {
        label = shrinking ? rounded(adjustment * 100) + '%に縮小' : adjustment + '倍に拡大';
      }
      const tile = card(heading(row.number), note(label));
      scaleGrid.append(tile);
      scaleReport.textContent = (index + 1) + '/' + rows.length + '件を確認中';
      try {
        const patch = destination && eligible ? (previous?.frame ? placementPatch(previous.frame, destination, settingsFor(row)) : null)
          : adjustment == null ? null : shrinking ? { compositionScale: adjustment } : { scale: adjustment, manualPosition: !canPlaceImage(row) };
        const output = patch ? await runtime.run({ blob: commands.getImage(row.imageId)?.original, type, settings: renderSettings(workNow(), { ...settingsFor(row), ...patch }) })
          : previous;
        if (!active()) return;
        if (!output?.png) throw new Error('画像を表示できません。');
        const url = runtime.url(output.png);
        batchUrls.push(url);
        tile.append(el('img', { src: url, alt: row.number + ' の一括' + batchVerb() + 'プレビュー',
          class: 'image-checker review-output', width: output.result.width, height: output.result.height }));
        if (!patch && destination && eligible && previous?.frame?.artwork) {
          tile.append(note('すでに指定の位置にあるため対象外です。'));
        } else if (patch && destination && output.result.blank) {
          tile.append(note('空白のため対象外です。'));
        } else if (patch && automatic && (hasOutputEdge(output.result) || output.result.blank)) {
          tile.append(note('端の警告を解消できなかったため対象外です。'));
        } else if (patch) {
          targets.set(row.number, { row, patch });
          if ((destination || shrinking) && hasOutputEdge(output.result)) tile.append(note('端の警告が残ります。'));
          else if (shrinking && hasOutputEdge(previous?.result)) tile.append(note('提出画像の端の警告が解消しました。'));
        }
      } catch {
        if (!active()) return;
        tile.append(note('プレビューを表示できません。対象外です。'));
      }
    }
    batchTargets = targets;
    confirmation.disabled = !targets.size;
    scaleReport.textContent = destination
      ? '対象' + targets.size + '件／調整済みのため対象外' + rows.filter(row => !eligibleForBatch(row)).length + '件'
      : targets.size + '件に' + batchVerb() + 'を適用できます。';
  }
  const enlargement = labeled('共通の拡大率（倍）', scaleInput);
  const previewControl = button('', previewBatch);
  batchDialog.append(batchTitle, batchHelp, adjustedField, enlargement, reductionMode, fixedInput,
    actions(previewControl, button('キャンセル', () => batchDialog.close())), scaleReport, scaleGrid, confirmation);
  function openBatch(reduce, position = '') {
    destination = position;
    shrinking = reduce;
    const verb = batchVerb();
    if (running) { result.textContent = '画像の判定が終わってから一括' + verb + 'を開いてください。'; return; }
    includeAdjusted.checked = false;
    adjustedField.hidden = !destination;
    previewControl.hidden = Boolean(destination);
    batchTitle.textContent = '一括' + verb + 'のプレビュー';
    batchDialog.setAttribute('aria-label', batchTitle.textContent);
    batchHelp.textContent = destination ? '登録画像全体が対象です。倍率は維持し、四隅は絵柄の端を10pxの余白に合わせます。変更した画像は未確認に戻ります。'
      : reduce ? '倍率と位置が初期値の未確認画像を、文字ごと中央に向けて縮小します。切り出しの境界の警告は別に確認してください。'
      : '倍率1.00・X/Yとも0の画像だけを拡大します。確定するまで画像は変わりません。';
    previewControl.textContent = verb + '後をプレビューする';
    confirmation.textContent = 'プレビューの内容で一括' + verb + 'する';
    enlargement.hidden = reduce || Boolean(destination);
    reductionMode.hidden = !reduce;
    fixedInput.hidden = !reduce || isAutomatic();
    batchDialog.showModal();
    void previewBatch();
  }
  const enlarge = button('未調整の画像を一括拡大する', () => openBatch(false));
  const shrink = button('未確認の画像を一括縮小する', () => openBatch(true));
  const registered = work.designs.filter(item => item.imageId).map(item => item.number);
  const toggle = button('まとめて操作', event => {
    selecting = !selecting;
    event.currentTarget.textContent = selecting ? 'まとめて操作を閉じる' : 'まとめて操作';
    result.textContent = selecting ? '一括OKは画像を選択し、一括配置は配置先を選んでください。' : '番号の選択を閉じました。';
    draw();
  });
  draw();
  queueMicrotask(() => { if (images.isConnected && registered.length) void scan(registered); });
  return [title('画像確認と完成イメージ'), counts, reviewCounts, link(letteringLabel, routes.lettering(work), 'button'), note(letteringHint),
    registered.length ? card(note('番号順に提出画像を並べています。各番号の判定を見て、調整や確認を進めます。'),
      actions(enlarge, shrink, toggle,
        button('要修正の画像の作り直し指示を作る', () => makePrompt(ungroupedFixNumbers(workNow())))),
      button('画像のチェックをやり直す', () => scan(registered, true)),
      note('チェックに失敗したときや、表示が古いときに押してください。'),
      background, labeled('要修正のみ表示', onlyFix), progress, result, box) : card(note('画像は未登録です。画像制作からシートやバラ画像を登録してください。'),
      link('画像制作を開く', routes.production(work), primary)),
    selectionPanel, savedRemakes, remake, images, batchDialog, sheetDialog,
    actions(link('画像制作に戻る', routes.production(work)), link('作品セットに戻る', routes.work(work)))];
}
