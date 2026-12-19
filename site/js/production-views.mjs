import { maxBackgroundFringeStrength } from './image-pixels.mjs';
import { letteringMark, transparencyModeFor } from './model.mjs';
import { referenceSettings } from './reference-views.mjs';
import { recropTool } from './image-edit-tools.mjs';
import { renderSettings, batchCounts, batchFor, pastBatches, batchKey, findSavedBatch, firstImportSheet, sheetLabel, importFrame, imageCounts, imagePrompt, numberFromFile } from './production.mjs';
import { routes } from './router.mjs';
import { el, link, title, heading, note, card, actions, button, labeled, errorBox, message, primary, select, copyText } from './ui.mjs';

export function promptBox(text, label = '画像生成指示文', copyLabel = '指示文をコピーする') {
  const field = el('textarea', { readonly: '', rows: '10', spellcheck: 'false' });
  field.value = text;
  const result = el('p', { role: 'status' });
  return card(heading(label), labeled('指示文の全文', field),
    button(copyLabel, async () => {
      if (!await copyText(field.value, result)) { field.focus(); field.select(); }
    }), result);
}

function layoutFields(layout, changed) {
  const inputs = ['cols', 'rows'].map(key => {
    const input = el('input', { type: 'number', min: '1', max: '8', step: '1', inputmode: 'numeric' });
    input.value = layout[key];
    input.addEventListener('change', () => changed(...inputs.map(field => field.valueAsNumber)));
    return input;
  });
  return el('div', { class: 'image-layout' }, labeled('列数', inputs[0]), labeled('行数', inputs[1]));
}

function validLayout(cols, rows) {
  if (![cols, rows].every(value => Number.isInteger(value) && value >= 1 && value <= 8)) {
    throw new Error('列数と行数は1〜8の整数を入力してください。');
  }
}

export function productionView(series, work, commands) {
  let batch = batchFor(work);
  const result = el('p', { role: 'status' });
  const error = errorBox();
  const current = el('p', {});
  const prompt = el('div');
  const remaining = work.designs.filter(item => item.complete && !item.imageId).length;
  const options = Object.fromEntries(batchCounts.filter(size => size <= remaining).map(size => [size, size + '個']));
  const count = select('今回作る個数', 'batchCount', { ...options, all: '残りすべて' });
  const countField = count.querySelector('select');
  const history = el('details', {}, el('summary', {}, '過去のバッチ'));
  const historyButtons = actions();
  history.append(historyButtons);
  const sheetImport = el('div');
  function refresh() {
    const latest = commands.getWork(work.id);
    batch = batchFor(latest);
    const past = pastBatches(latest, batch);
    const savedCount = countField.querySelector('[data-saved-count]');
    savedCount?.remove();
    if (batch.count !== 'all' && !Object.hasOwn(options, batch.count)) {
      countField.append(el('option', { value: batch.count, 'data-saved-count': '' }, batch.count + '個（現在の編成）'));
    }
    countField.value = batch.count;
    history.hidden = !past.length;
    historyButtons.replaceChildren(...past.map(previous => {
      const numbers = previous.numbers;
      const label = numbers.length > 1 && numbers.every((number, i) => +number === +numbers[0] + i)
        ? numbers[0] + '〜' + numbers.at(-1) : numbers.join('、') || '対象なし';
      const layout = previous.sheets.map(sheet => sheet.cols + '×' + sheet.rows).join('／');
      return el('div', {},
        button(label + (layout ? '（' + layout + '）' : ''), () => {
          update(() => commands.regroupBatch(work.id, previous), '過去のバッチに切り替えました。');
        }),
        previous.sheets.length ? link(label + ' のシートを取り込む', routes.sheet(work, null, batchKey(previous))) : null);
    }));
    const pendingNumbers = new Set(latest.designs.filter(item => !item.imageId).map(item => item.number));
    sheetImport.replaceChildren(...(batch.sheets.length
      ? [link('まとめて1枚で取り込む', routes.sheet(work), primary)] : []));
    current.textContent = batch.numbers.length ? '対象番号 — ' + batch.numbers.join('、')
      : '設計が完成した未登録の番号がありません。手持ちの画像は「1個ずつ取り込む」から追加・差し替えできます。';
    prompt.replaceChildren(...batch.sheets.map((sheet, index) => {
      const pending = sheet.numbers.filter(number => pendingNumbers.has(number));
      const layout = layoutFields(sheet, (cols, rows) => {
        try {
          validLayout(cols, rows);
          save({ ...batch, sheets: batch.sheets.map((old, i) => i === index ? { ...old, cols, rows } : old) },
            'シート' + (index + 1) + 'の配置を変更しました。');
        } catch (failure) { message(error, failure); }
      });
      return card(heading(sheetLabel(sheet, index)), note(pending.length ? '未登録 — ' + pending.join('、') : '登録済み'), layout,
        batch.sheets.length > 1 ? link('シート' + (index + 1) + 'を取り込む', routes.sheet(work, index)) : null,
        sheet.cols * sheet.rows >= sheet.numbers.length ? promptBox(imagePrompt(series, latest, sheet.numbers, sheet))
          : note('全対象を配置するには ' + sheet.numbers.length + ' セル以上が必要です。'));
    }));
  }
  function save(next, text) {
    update(() => commands.saveBatch(work.id, next), text);
  }
  function update(apply, text) {
    try {
      apply();
      result.textContent = text;
      message(error);
      refresh();
    } catch (failure) { message(error, failure); }
  }
  const requested = () => countField.value === 'all' ? 'all' : Number(countField.value);
  function regroup() {
    const next = batchFor(commands.getWork(work.id), requested(), true, true);
    update(() => commands.regroupBatch(work.id, next), next.numbers.length + '件を' + next.sheets.length + '枚のシートに編成しました。');
  }
  count.addEventListener('change', () => regroup());
  refresh();
  const counts = imageCounts(work);
  const incomplete = work.designs.filter(item => !item.complete).map(item => item.number);
  return [title('画像制作'), note('設計 → 画像制作 → 画像確認 → 提出データ'),
    el('p', {}, '画像 ' + counts.registered + '/' + work.count + '・OK ' + counts.ok + '/' + work.count),
    card(heading('今回作る画像'), count, current,
      actions(sheetImport, link('1個ずつ取り込む', routes.loose(work), 'button')),
      button('未登録の番号でバッチを組み直す', regroup), history, result, error,
      incomplete.length ? note('設計が未完成の番号 — ' + incomplete.join('、')) : null),
    prompt,
    counts.registered || work.imageBatch || work.imageBatchHistory?.length
      ? el('details', {}, el('summary', {}, '参照画像'), referenceSettings('works', work, commands, series))
      : referenceSettings('works', work, commands, series),
    actions(link('登録画像を調整・確認する', routes.review(work)), link('作品セットに戻る', routes.work(work)))];
}

const allowedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];
const picker = attrs => el('input', { type: 'file', accept: allowedTypes.join(','), ...attrs });
async function sourceFile(file) {
  const ext = /\.(png|jpe?g|webp|gif|avif)$/i.exec(file.name)?.[1].toLowerCase().replace(/^jpg$/, 'jpeg');
  const type = allowedTypes.includes(file.type) ? file.type : (ext ? 'image/' + ext : '');
  if (!type || !file.size) throw new Error(file.name + ' — PNG、JPEG、WebP、GIF、AVIFの画像を選んでください。');
  try { return { name: file.name, blob: new Blob([await file.arrayBuffer()], { type }) }; }
  catch { throw new Error(file.name + ' — ファイルを読み込めませんでした。選び直してください。'); }
}

function fringeControl(work, commands, box, refresh) {
  if (transparencyModeFor(work) !== 'color-key' || !work.backgroundColor) return null;
  const slider = el('input', { type: 'range', min: '0', max: String(maxBackgroundFringeStrength), step: '1' });
  slider.value = work.backgroundFringeStrength ?? 0;
  const value = el('output', {}, slider.value === '0' ? '標準' : slider.value + '%');
  slider.addEventListener('input', () => {
    try {
      commands.saveBackgroundFringeStrength(work.id, slider.valueAsNumber);
      message(box);
      refresh();
    } catch (error) {
      slider.value = commands.getWork(work.id).backgroundFringeStrength ?? 0;
      message(box, error);
    }
    value.textContent = slider.value === '0' ? '標準' : slider.value + '%';
  });
  return el('div', {}, labeled('背景色の取り方', slider), value,
    note('色残りが見えるときだけ右へ動かしてください。強さはこの作品に保存されます。'));
}

function importActions(work, result) {
  return actions(link('登録画像を調整・確認する', routes.review(work), result ? primary : 'button'),
    link('画像制作に戻る', routes.production(work)));
}

export function sheetView(work, commands, runtime, index = null, historyKey = null, { onRegistered, onCancel } = {}) {
  let plan = historyKey === null ? batchFor(work) : findSavedBatch(work, historyKey);
  if (!plan) return [title('シート画像を取り込む'), note('このバッチが見つかりません。画像制作画面で対象を確認してください。'),
    importActions(work)];
  const pending = sheet => sheet.numbers.filter(number => !commands.getWork(work.id).designs.find(item => item.number === number)?.imageId);
  const pendingNumbers = new Set(work.designs.filter(item => !item.imageId).map(item => item.number));
  const replacing = plan.numbers.length > 0 && plan.numbers.every(number => !pendingNumbers.has(number));
  const requested = index ?? firstImportSheet(plan, pendingNumbers);
  const selected = Math.max(0, Math.min(requested, plan.sheets.length - 1));
  let batch = plan.sheets[selected] ?? { numbers: [], cols: 4, rows: 2 };
  const field = picker();
  const result = el('p', { role: 'status' });
  const box = errorBox();
  const preview = el('div', { class: 'image-grid' });
  const confirmArea = el('div');
  const cancel = onCancel ? button('取り込みをキャンセル', onCancel) : null;
  const next = el('div', {}, onCancel ? null : importActions(work));
  let generation = 0;
  let registering = false;
  let selectedFile;
  const fringe = fringeControl(work, commands, box, () => { if (selectedFile) void inspect(); });
  const fringeSlider = fringe?.querySelector('input');
  function clear() {
    generation++;
    runtime.cancel();
    runtime.clearUrls();
    preview.replaceChildren();
    confirmArea.replaceChildren();
    message(box);
    result.textContent = '';
  }
  const layout = layoutFields(batch, (cols, rows) => {
    clear();
    try {
      validLayout(cols, rows);
      batch = { ...batch, cols, rows };
      plan = { ...plan, sheets: plan.sheets.map((sheet, i) => i === selected ? batch : sheet) };
      if (historyKey === null) commands.saveBatch(work.id, plan);
      result.textContent = '配置を ' + cols + '列×' + rows + '行 に変更しました。';
      if (selectedFile) void inspect();
    } catch (error) { message(box, error); }
  });
  async function inspect() {
    if (registering) { message(box, new Error('画像の登録が完了してから再試行してください。')); return; }
    clear();
    const token = generation;
    if (!selectedFile) { message(box, new Error('シート画像を選んでください。')); return; }
    try {
      validLayout(batch.cols, batch.rows);
      if (!batch.numbers.length) throw new Error('画像制作画面で設計完成の番号を編成してください。');
      if (batch.cols * batch.rows < batch.numbers.length) throw new Error('全対象を配置するために列数または行数を増やしてください。');
      result.textContent = 'シートを読み込んでいます…';
      const source = await sourceFile(selectedFile);
      if (token !== generation || !preview.isConnected) return;
      const latestWork = commands.getWork(work.id);
      const defaults = renderSettings(latestWork, importFrame(latestWork));
      const split = await runtime.run({ blob: source.blob, type: work.type, settings: defaults, layout: batch },
        progress => { if (token === generation) result.textContent = progress; });
      if (token !== generation || !preview.isConnected) return;
      const assignments = [];
      const warningsByCell = new Map();
      const warned = () => [...warningsByCell].filter(([, warnings]) => warnings.length).map(([label]) => label);
      const updateSummary = () => {
        result.textContent = '分割プレビューを作成しました。' + (warned().length ? '警告 — ' + warned().join('、') : '警告はありません。');
      };
      const latest = commands.getWork(work.id);
      for (const [i, cell] of split.cells.entries()) {
        const number = batch.numbers[i];
        const label = number ?? 'セル ' + (i + 1);
        const warnings = number ? cell.result.warnings : (cell.result.blank ? [] : ['対象外のセルに絵があります。配置を確認してください。']);
        warningsByCell.set(label, warnings);
        const notice = el('div', {}, warnings.map(warning => el('p', { class: 'error' }, warning)));
        let url = runtime.url(cell.png);
        const image = el('img', { class: 'image-checker', src: url, alt: 'セル ' + (i + 1) + ' の分割結果' });
        const assignment = number ? { number, source: 0, crop: cell.crop, threshold: defaults.threshold, result: cell.result } : null;
        if (assignment) assignments.push(assignment);
        const tool = assignment ? recropTool({ original: source.blob }, () => assignment.crop, async crop => {
          const output = await runtime.run({ blob: source.blob, type: work.type, settings: { ...defaults, crop } });
          Object.assign(assignment, { crop, result: output.result });
          runtime.release(url);
          url = runtime.url(output.png);
          image.src = url;
          warningsByCell.set(label, output.result.warnings);
          notice.replaceChildren(...output.result.warnings.map(warning => el('p', { class: 'error' }, warning)));
          updateSummary();
        }) : null;
        preview.append(card(heading('セル ' + (i + 1) + (number ? ' → ' + number : '（対象外）')), image,
          number ? note(latest.designs.find(item => item.number === number)?.imageId
            ? '登録済み画像を差し替え、未確認に戻します。' : '未登録の番号に画像を追加します。') : null,
          notice, tool ? button(number + ' の切り出し枠を調整する', tool.open) : null, tool?.dialog));
      }
      updateSummary();
      confirmArea.append(note('警告のあるセルも登録できます。登録後に番号ごとに調整できます。'),
        button('この配置で画像を登録する', async event => {
          registering = true;
          event.currentTarget.disabled = true;
          field.disabled = true;
          if (fringeSlider) fringeSlider.disabled = true;
          if (cancel) cancel.disabled = true;
          for (const control of layout.querySelectorAll('input')) control.disabled = true;
          try {
            await commands.registerImages(work.id, [{ ...source, width: split.width, height: split.height }], assignments, 'sheet', historyKey === null ? plan : undefined);
            if (onRegistered) { onRegistered(assignments.map(row => row.number)); return; }
            confirmArea.replaceChildren();
            result.textContent = assignments.length + '件を登録しました。' + (warned().length ? '警告 — ' + warned().join('、') : '');
            const following = plan.sheets.findIndex((sheet, i) => i > selected && (replacing || pending(sheet).length));
            next.replaceChildren(el('div', {}, following < 0 ? null : link(sheetLabel(plan.sheets[following], following) + 'の取り込みへ進む', routes.sheet(work, following, historyKey), primary),
              note('未登録の対象 — ' + (plan.sheets.flatMap(pending).join('、') || 'なし')), importActions(work, true)));
          } catch (error) { message(box, error); }
          finally {
            registering = false;
            const control = confirmArea.querySelector('button');
            if (control) control.disabled = false;
            field.disabled = false;
            if (fringeSlider) fringeSlider.disabled = false;
            if (cancel) cancel.disabled = false;
            for (const input of layout.querySelectorAll('input')) input.disabled = false;
          }
        }, 'primary'));
    } catch (error) {
      if (token !== generation || !preview.isConnected) return;
      result.textContent = '';
      message(box, error);
    }
  }
  field.addEventListener('change', () => { selectedFile = field.files[0]; void inspect(); });
  return [onCancel ? heading('生成したシートを取り込む')
    : title(replacing ? 'シート画像で差し替え取り込む' : 'シート画像を分割して取り込む'),
    card(batch.numbers.length ? heading(sheetLabel(batch, selected)) : null, note('生成指示と同じ配置で左上から番号順に分けます。絵の間の余白を探し、見つからない境界は等分します。'),
      note('割り当てる番号 — ' + (batch.numbers.join('、') || '対象なし')), layout, labeled('シート画像を選ぶ', field), fringe,
      button('分割プレビューを確認する', inspect), result, box),
    preview, confirmArea, cancel, next];
}

export function looseView(work, commands, runtime, fromLettering = false) {
  const field = picker({ multiple: '' });
  const result = el('p', { role: 'status' });
  const box = errorBox();
  const preview = el('div');
  const next = el('div', {}, importActions(work));
  let generation = 0;
  let registering = false;
  const keep = el('input', { type: 'checkbox', onchange: () => { if (field.files.length) void inspect(); } });
  keep.checked = fromLettering;
  const numbersByFile = new Map();
  const fringe = fringeControl(work, commands, box, () => { if (field.files.length) void inspect(); });
  const fringeSlider = fringe?.querySelector('input');
  field.addEventListener('change', () => { numbersByFile.clear(); void inspect(); });
  async function inspect() {
    if (registering) { message(box, new Error('画像の登録が完了してから再試行してください。')); return; }
    const token = ++generation;
    runtime.cancel();
    runtime.clearUrls();
    preview.replaceChildren();
    message(box);
    const files = [...field.files];
    if (!files.length) { result.textContent = '登録する画像を選んでください。'; return; }
    if (files.length > work.count) { message(box, new Error(work.count + '枚以下を選んでください。')); return; }
    const sources = [];
    const entries = [];
    const keepLayout = keep.checked;
    const latestWork = commands.getWork(work.id);
    const defaults = renderSettings(latestWork, importFrame(latestWork));
    for (const [i, file] of files.entries()) {
      try {
        result.textContent = i + 1 + '/' + files.length + '枚目を確認中 — ' + file.name;
        const source = await sourceFile(file);
        if (token !== generation || !preview.isConnected) return;
        const processed = await runtime.run({ blob: source.blob, type: work.type, settings: defaults, keepLayout });
        if (token !== generation || !preview.isConnected) return;
        sources.push({ ...source, width: processed.width, height: processed.height });
        entries.push({ source: sources.length - 1, name: file.name, file, number: numbersByFile.get(file) ?? numberFromFile(file.name, work), processed });
      } catch (error) {
        if (token !== generation || !preview.isConnected) return;
        entries.push({ name: file.name, error: error.message });
      }
    }
    const assignments = entries.filter(row => !row.error);
    const status = el('p', { role: 'status' });
    function refresh() {
      const latest = commands.getWork(work.id);
      for (const entry of assignments) {
        const item = latest.designs.find(item => item.number === entry.number);
        entry.label.textContent = !item ? '番号を選んでください。'
          : item.imageId ? item.number + ' の画像を差し替え、未確認に戻します。'
            : item.number + ' に新しい画像を追加します。';
      }
      const numbers = assignments.map(row => row.number);
      const valid = numbers.every(Boolean) && new Set(numbers).size === numbers.length;
      status.textContent = !numbers.length ? '登録できる画像がありません。'
        : valid ? numbers.length + '件を登録できます。' : 'すべての画像に異なる番号を割り当ててください。';
      confirm.disabled = !numbers.length || !valid;
    }
    const confirm = button('割り当てた画像を登録する', async event => {
      registering = true;
      const control = event.currentTarget;
      control.disabled = true;
      field.disabled = keep.disabled = true;
      if (fringeSlider) fringeSlider.disabled = true;
      message(box);
      try {
        await commands.registerImages(work.id, sources, assignments.map(entry =>
          ({ number: entry.number, source: entry.source, crop: entry.processed.crop, result: entry.processed.result, threshold: defaults.threshold, keepLayout })), 'loose');
        result.textContent = assignments.length + '件を登録しました。登録済み画像は差し替えました。';
        preview.replaceChildren();
        field.value = '';
        next.replaceChildren(importActions(work, true));
      } catch (error) { message(box, error); }
      finally {
        registering = false;
        field.disabled = keep.disabled = false;
        if (fringeSlider) fringeSlider.disabled = false;
        if (control.isConnected) refresh();
      }
    }, 'primary');
    for (const entry of entries) {
      if (entry.error) {
        preview.append(el('p', { class: 'error' }, entry.name + ' — ' + entry.error));
        continue;
      }
      const options = { '': '番号を選ぶ', ...Object.fromEntries(work.designs.map(item =>
        [item.number, item.number + letteringMark(item) + ' ' + (item.phrase || '') + (item.complete ? '' : '（設計未完成）')])) };
      const number = select(entry.name + ' の割り当て番号', 'number', options, entry.number);
      entry.label = note('');
      number.addEventListener('change', event => { entry.number = event.target.value; numbersByFile.set(entry.file, entry.number); refresh(); });
      preview.append(card(heading(entry.name), el('img', { class: 'image-checker image-thumb', src: runtime.url(entry.processed.png), alt: entry.name }),
        number, entry.label, ...entry.processed.result.warnings.map(text => el('p', { class: 'error' }, text))));
    }
    preview.append(status, confirm);
    result.textContent = files.length + '件の読み込みが完了しました。' +
      (entries.length !== assignments.length ? '読み込めなかったファイルは登録されません。' : '');
    refresh();
  }
  return [title('1個ずつ取り込む'), card(
    note('001.png、01.png、1.png のような名前は番号を自動で割り当てます。別の名前は登録前に番号を選べます。'),
    note('未登録の番号には追加します。登録済みの番号を選ぶと、元の画像を差し替えて確認状態を未確認に戻します。'),
    labeled('文字入れ済み画像の配置を維持する（提出サイズまたは4倍）', keep),
    labeled('バラ画像を選ぶ（複数可）', field), fringe, button('選んだ画像のチェックをやり直す', inspect), note('チェックに失敗したときや、表示が古いときに押してください。'), result, box), preview, next];
}
