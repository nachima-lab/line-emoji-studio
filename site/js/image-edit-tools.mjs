import { alphaBounds, cropWithin, applyStrokes, foreground } from './image-pixels.mjs';
import { el, button, heading, note, actions, labeled, errorBox, message } from './ui.mjs';

let dialogSequence = 0;
function panel(label, ...children) {
  const title = heading(label);
  title.id = 'image-tool-' + ++dialogSequence;
  return el('dialog', { class: 'image-tool', 'aria-labelledby': title.id }, title, ...children);
}

export function recropTool(source, originalCrop, save) {
  const image = el('img', { alt: '元のシート全体', draggable: 'false' });
  const frame = el('div', { class: 'sheet-crop-frame', 'aria-hidden': 'true' });
  const surface = el('div', { class: 'sheet-crop-surface' }, image, frame);
  const status = note('');
  const box = errorBox();
  let crop, width, height, drag, url;
  const dialog = panel('元のシートから切り出し直す', note('枠を移動したり、広げたりして絵全体を囲みます。'),
    surface, status, box);
  function draw() {
    for (const [key, value] of Object.entries({ left: crop.x / width, top: crop.y / height, width: crop.w / width, height: crop.h / height })) {
      frame.style[key] = value * 100 + '%';
    }
    status.textContent = '位置 ' + crop.x + ', ' + crop.y + '／範囲 ' + crop.w + '×' + crop.h + 'px';
  }
  function change(dx, dy, grow = 0, start = crop) {
    const w = Math.max(1, Math.min(width, start.w + 2 * grow));
    const h = Math.max(1, Math.min(height, start.h + 2 * grow));
    crop = cropWithin({ x: Math.min(width - w, start.x + dx - grow), y: Math.min(height - h, start.y + dy - grow), w, h }, width, height);
    draw();
  }
  frame.addEventListener('pointerdown', event => {
    if (!crop || drag) return;
    frame.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, crop };
  });
  frame.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    change((event.clientX - drag.x) * width / image.clientWidth, (event.clientY - drag.y) * height / image.clientHeight, 0, drag.crop);
  });
  for (const event of ['pointerup', 'pointercancel']) frame.addEventListener(event, () => { drag = null; });
  const controls = actions(...[['左へ', -8, 0], ['右へ', 8, 0], ['上へ', 0, -8], ['下へ', 0, 8],
    ['枠を広げる', 0, 0, 8], ['枠を狭める', 0, 0, -8]].map(([label,x,y,g]) =>
    button(label, () => { if (crop) change(x,y,g); })));
  const commit = button('この範囲で登録', async () => {
    if (!crop) return;
    commit.disabled = true;
    try { await save(crop); dialog.close(); }
    catch (error) { message(box, error); }
    finally { commit.disabled = false; }
  }, 'primary');
  dialog.append(controls, actions(commit, button('閉じる', () => dialog.close())));
  dialog.addEventListener('close', () => { if (url) URL.revokeObjectURL(url); url = null; image.removeAttribute('src'); });
  return { dialog, async open() {
    dialog.showModal();
    message(box);
    commit.disabled = true;
    controls.hidden = true;
    crop = null;
    try {
      url = URL.createObjectURL(source.original);
      image.src = url;
      await image.decode();
      if (!dialog.open) return;
      width = image.naturalWidth;
      height = image.naturalHeight;
      crop = cropWithin(typeof originalCrop === 'function' ? originalCrop() : originalCrop, width, height);
      draw();
      controls.hidden = false;
      commit.disabled = false;
    } catch { message(box, new Error('元のシートを読み込めませんでした。閉じてもう一度お試しください。')); }
  } };
}

export function eraserTool(source, getSettings, save) {
  const canvas = el('canvas', { 'aria-label': '消しゴムの作業画像' });
  const cursor = el('div', { class: 'brush-cursor', hidden: '', 'aria-hidden': 'true' });
  const limit = el('span', { class: 'visible-image-bounds', hidden: '', 'aria-hidden': 'true' });
  const showLimit = el('input', { type: 'checkbox', onchange: () => paint() });
  const surface = el('div', { class: 'eraser-surface' }, canvas, limit, cursor);
  const viewport = el('div', { class: 'eraser-viewport image-checker' }, surface);
  const box = errorBox();
  const result = el('p', { role: 'status' });
  const size = el('input', { type: 'range', min: '4', max: '90', value: '24' });
  const mode = el('select', {}, el('option', { value: 'erase' }, '消す'), el('option', { value: 'restore' }, '戻す'));
  const modeMove = el('option', { value: 'move' }, '移動（上下左右ボタン）');
  const context = canvas.getContext('2d');
  const mask = document.createElement('canvas');
  const brush = mask.getContext('2d', { willReadFrequently: true });
  let original, crop, previous, strokes, redo, active, zoom, busy, drawing;
  const ask = el('div', { hidden: '' });
  const dialog = panel('不要な映り込みを消す', note('「戻す」でなぞった場所だけ、作業開始前の画像に戻します。'),
    labeled('移動に使う絵の範囲を表示する（不透明度128以上）', showLimit), viewport, result, box);
  function paint() {
    if (!original) return;
    const layer = (previous.at(-1)?.layer ?? 0) + 1;
    const edits = [...strokes, ...(active ? [active] : [])].map(stroke => ({ ...stroke, layer }));
    const pixels = new ImageData(new Uint8ClampedArray(original.data), canvas.width, canvas.height);
    applyStrokes(pixels.data, brush, [...previous, ...edits], crop, canvas.width, canvas.height);
    context.putImageData(pixels, 0, 0);
    const shown = showLimit.checked && (alphaBounds(pixels.data, canvas.width, canvas.height)
      ?? alphaBounds(pixels.data, canvas.width, canvas.height, 16));
    limit.hidden = !shown;
    if (shown) for (const [key, value] of Object.entries({ left: shown.x / canvas.width, top: shown.y / canvas.height,
      width: shown.w / canvas.width, height: shown.h / canvas.height })) limit.style[key] = value * 100 + '%';
    undo.disabled = !strokes.length;
    again.disabled = !redo.length;
  }
  function redraw() {
    if (!drawing) drawing = requestAnimationFrame(() => { drawing = 0; paint(); });
  }
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.min(rect.width, Math.max(0, event.clientX - rect.left));
    const y = Math.min(rect.height, Math.max(0, event.clientY - rect.top));
    cursor.style.left = x + 'px';
    cursor.style.top = y + 'px';
    const diameter = active.size / crop.w * rect.width + 'px';
    cursor.style.width = cursor.style.height = diameter;
    return { x: crop.x + x * crop.w / rect.width, y: crop.y + y * crop.h / rect.height };
  }
  canvas.addEventListener('pointerdown', event => {
    if (!original || active || busy || !ask.hidden || mode.value === 'move') return;
    canvas.setPointerCapture(event.pointerId);
    const diameter = Number(size.value) * crop.w / Math.max(1, canvas.clientWidth / zoom);
    active = { id: event.pointerId, mode: mode.value, size: diameter, points: [] };
    active.points.push(point(event));
    cursor.hidden = false;
    redraw();
  });
  canvas.addEventListener('pointermove', event => {
    if (active?.id !== event.pointerId) return;
    active.points.push(point(event));
    redraw();
  });
  for (const event of ['pointerup', 'pointercancel']) canvas.addEventListener(event, input => {
    if (active?.id !== input.pointerId) return;
    const { id, ...stroke } = active;
    if (input.type === 'pointerup') {
      const last = point(input);
      const prior = stroke.points.at(-1);
      if (last.x !== prior.x || last.y !== prior.y) stroke.points.push(last);
    }
    strokes.push(stroke);
    active = null;
    redo = [];
    cursor.hidden = true;
    redraw();
  });
  function requestClose() {
    if (busy) return;
    if (!strokes?.length) dialog.close();
    else {
      ask.hidden = false;
      ask.querySelector('button').focus();
    }
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); requestClose(); });
  dialog.addEventListener('close', () => {
    original = null;
    if (drawing) cancelAnimationFrame(drawing);
    drawing = 0;
    canvas.width = canvas.height = mask.width = mask.height = 1;
  });
  const undo = button('元に戻す', () => { if (!busy && strokes.length) { redo.push(strokes.pop()); paint(); } });
  const again = button('やり直す', () => { if (!busy && redo.length) { strokes.push(redo.pop()); paint(); } });
  const movement = actions(...[['左へ', -80, 0], ['右へ', 80, 0], ['上へ', 0, -80], ['下へ', 0, 80]].map(([label,x,y]) =>
    button(label, () => viewport.scrollBy(x,y))));
  mode.addEventListener('change', () => { movement.hidden = mode.value !== 'move'; });
  function magnify(value) {
    zoom = Math.min(4, Math.max(1, value));
    surface.style.width = zoom * 100 + '%';
    if (zoom > 1) mode.append(modeMove);
    else { modeMove.remove(); if (mode.value !== 'restore') mode.value = 'erase'; }
    movement.hidden = mode.value !== 'move';
    result.textContent = '作業表示 ' + zoom + '倍';
  }
  const commit = button('保存して閉じる', async () => {
    if (busy) return;
    busy = true;
    for (const button of ask.querySelectorAll('button')) button.disabled = true;
    try {
      // A restore stroke edits only this session's marks. Preserve the mask at
      // the start of the session by composing this session separately.
      await save([...previous, ...strokes.map(stroke => ({ ...stroke, layer: (previous.at(-1)?.layer ?? 0) + 1 }))]);
      dialog.close();
    } catch (error) { message(box, error); }
    finally {
      busy = false;
      for (const button of ask.querySelectorAll('button')) button.disabled = false;
    }
  }, 'primary');
  ask.append(note('消しゴムの変更が未保存です。'), actions(commit,
    button('破棄して閉じる', () => dialog.close()), button('編集を続ける', () => { ask.hidden = true; })));
  dialog.append(labeled('消しゴムの大きさ', size), labeled('ブラシの操作', mode),
    actions(undo, again, button('＋ 作業表示を拡大', () => magnify(zoom + 1)), button('− 作業表示を縮小', () => magnify(zoom - 1))),
    movement, button('消しゴムを閉じる', requestClose), ask);
  return { dialog, async open() {
    original = null;
    strokes = [];
    redo = [];
    active = null;
    previous = getSettings().strokes ?? [];
    ask.hidden = cursor.hidden = true;
    mode.value = 'erase';
    magnify(1);
    message(box);
    dialog.showModal();
    const image = new Image();
    const url = URL.createObjectURL(source.original);
    try {
      image.src = url;
      await image.decode();
      if (!dialog.open) return;
      const settings = getSettings();
      crop = cropWithin(settings.crop, image.naturalWidth, image.naturalHeight);
      const factor = Math.min(1, 720 / Math.max(crop.w, crop.h));
      canvas.width = mask.width = Math.max(1, Math.round(crop.w * factor));
      canvas.height = mask.height = Math.max(1, Math.round(crop.h * factor));
      context.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, canvas.width, canvas.height);
      original = context.getImageData(0, 0, canvas.width, canvas.height);
      foreground(original.data, canvas.width, canvas.height, settings);
      paint();
    } catch { message(box, new Error('画像を読み込めませんでした。閉じてもう一度お試しください。')); }
    finally { URL.revokeObjectURL(url); }
  } };
}
