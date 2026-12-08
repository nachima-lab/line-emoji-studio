import { batchFor, defaultFrame, imageCounts, imagePrompt, numberFromFile } from './production.mjs';
import { routes } from './router.mjs';
import { el, link, title, heading, note, card, actions, button, labeled, errorBox, message, primary, select, copyText } from './ui.mjs';

export function promptBox(text, label = '画像生成指示文') {
  const field = el('textarea', { readonly: '', rows: '10', spellcheck: 'false' });
  field.value = text;
  const result = el('p', { role: 'status' });
  return card(heading(label), labeled('指示文の全文', field),
    button('指示文をコピーする', async () => {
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
  const count = select('今回作る個数', 'batchCount', Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [i + 1, i + 1 + '枚'])), batch.count);
  function refresh() {
    current.textContent = batch.numbers.length ? '対象番号 — ' + batch.numbers.join('、')
      : '設計が完成した番号がありません。設計を完成にするか、既にある画像を取り込めます。';
    prompt.replaceChildren();
    if (batch.numbers.length && batch.cols * batch.rows >= batch.numbers.length) {
      prompt.append(promptBox(imagePrompt(series, work, batch.numbers, batch)));
    } else if (batch.numbers.length) {
      prompt.append(note('全対象を配置するには ' + batch.numbers.length + ' セル以上が必要です。'));
    }
  }
  function save(batchValue, text) {
    try {
      commands.saveBatch(work.id, batchValue);
      batch = batchValue;
      result.textContent = text;
      message(error);
      refresh();
    } catch (failure) { message(error, failure); }
  }
  const layout = layoutFields(batch, (cols, rows) => {
    try {
      validLayout(cols, rows);
      save({ ...batch, cols, rows }, 'シートの配置を変更しました。取込画面でもこの配置を使います。');
    } catch (failure) { message(error, failure); }
  });
  function regroup(size) {
    const next = batchFor({ ...commands.getWork(work.id), imageBatch: undefined }, size, true);
    if (size === batch.count && next.numbers.length && batch.cols * batch.rows >= next.numbers.length) {
      Object.assign(next, { cols: batch.cols, rows: batch.rows });
    }
    save(next, next.numbers.length + '件で今回のバッチを組みました。列数と行数は手動でも変更できます。');
    const [cols, rows] = layout.querySelectorAll('input');
    cols.value = next.cols;
    rows.value = next.rows;
  }
  count.addEventListener('change', event => regroup(Number(event.target.value)));
  refresh();
  const counts = imageCounts(work);
  const incomplete = work.designs.filter(item => !item.complete).map(item => item.number);
  return [title('画像制作'), note('設計 → 画像制作 → 画像確認 → 提出データ'),
    el('p', {}, '画像 ' + counts.registered + '/' + work.count + '・OK ' + counts.ok + '/' + work.count),
    card(heading('今回作る画像'), note('設計が完成した番号から未登録の画像を優先して、最大8件を選びます。'),
      count, current, layout,
      button('未登録の番号でバッチを組み直す', () => regroup(batch.count)), result, error,
      incomplete.length ? note('設計が未完成の番号 — ' + incomplete.join('、')) : null),
    prompt,
    card(heading('生成した画像を取り込む'), note('複数の絵を1枚に並べた画像を、配置に沿って分けます。'),
      link('シート画像を分割して取り込む', routes.sheet(work), primary),
      note('1番号ずつの画像を追加します。登録済みの番号に割り当てると差し替えになります。'),
      link('バラ画像を追加・差し替えする', routes.loose(work), 'button')),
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

function importActions(work, result) {
  return actions(link('登録画像を調整・確認する', routes.review(work), result ? primary : 'button'),
    link('画像制作に戻る', routes.production(work)));
}

export function sheetView(work, commands, runtime) {
  let batch = batchFor(work);
  const field = picker();
  const result = el('p', { role: 'status' });
  const box = errorBox();
  const preview = el('div', { class: 'image-grid' });
  const confirmArea = el('div');
  const next = el('div', {}, importActions(work));
  let generation = 0;
  let registering = false;
  let selectedFile;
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
      commands.saveBatch(work.id, batch);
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
      const split = await runtime.run({ blob: source.blob, type: work.type, settings: defaultFrame, layout: batch },
        progress => { if (token === generation) result.textContent = progress; });
      if (token !== generation || !preview.isConnected) return;
      const assignments = [];
      const warned = [];
      const latest = commands.getWork(work.id);
      for (const [i, cell] of split.cells.entries()) {
        const number = batch.numbers[i];
        const warnings = number ? cell.result.warnings : (cell.result.blank ? [] : ['対象外のセルに絵があります。配置を確認してください。']);
        if (warnings.length) warned.push(number ?? 'セル ' + (i + 1));
        if (number) assignments.push({ number, source: 0, crop: cell.crop, result: cell.result });
        preview.append(card(heading('セル ' + (i + 1) + (number ? ' → ' + number : '（対象外）')),
          el('img', { class: 'image-checker', src: runtime.url(cell.png), alt: 'セル ' + (i + 1) + ' の分割結果' }),
          number && latest.designs.find(item => item.number === number)?.imageId ? note('登録済み画像を差し替えます。') : null,
          ...warnings.map(warning => el('p', { class: 'error' }, warning))));
      }
      result.textContent = '分割プレビューを作成しました。' + (warned.length ? '警告 — ' + warned.join('、') : '警告はありません。');
      confirmArea.append(note('警告のあるセルも登録できます。登録後に番号ごとに調整できます。'),
        button('この配置で画像を登録する', async event => {
          registering = true;
          event.currentTarget.disabled = true;
          field.disabled = true;
          for (const control of layout.querySelectorAll('input')) control.disabled = true;
          try {
            await commands.registerImages(work.id, [{ ...source, width: split.width, height: split.height }], assignments, 'sheet', batch);
            confirmArea.replaceChildren();
            result.textContent = assignments.length + '件を登録しました。' + (warned.length ? '警告 — ' + warned.join('、') : '');
            next.replaceChildren(importActions(work, true));
          } catch (error) { message(box, error); }
          finally {
            registering = false;
            const control = confirmArea.querySelector('button');
            if (control) control.disabled = false;
            field.disabled = false;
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
  return [title('シート画像を分割して取り込む'),
    card(note('1枚の画像を、生成指示と同じ配置で左上から番号順に分けます。'),
      note('割り当てる番号 — ' + (batch.numbers.join('、') || '対象なし')), layout, labeled('シート画像を選ぶ', field),
      button('分割プレビューを確認する', inspect), result, box),
    preview, confirmArea, next];
}

export function looseView(work, commands, runtime) {
  const field = picker({ multiple: '' });
  const result = el('p', { role: 'status' });
  const box = errorBox();
  const preview = el('div');
  const next = el('div', {}, importActions(work));
  let generation = 0;
  let registering = false;
  field.addEventListener('change', inspect);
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
    for (const [i, file] of files.entries()) {
      try {
        result.textContent = i + 1 + '/' + files.length + '枚目を確認中 — ' + file.name;
        const source = await sourceFile(file);
        if (token !== generation || !preview.isConnected) return;
        const processed = await runtime.run({ blob: source.blob, type: work.type, settings: defaultFrame });
        if (token !== generation || !preview.isConnected) return;
        sources.push({ ...source, width: processed.width, height: processed.height });
        entries.push({ source: sources.length - 1, name: file.name, number: numberFromFile(file.name, work), processed });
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
      field.disabled = true;
      message(box);
      try {
        await commands.registerImages(work.id, sources, assignments.map(entry =>
          ({ number: entry.number, source: entry.source, crop: entry.processed.crop, result: entry.processed.result })), 'loose');
        result.textContent = assignments.length + '件を登録しました。登録済み画像は差し替えました。';
        preview.replaceChildren();
        field.value = '';
        next.replaceChildren(importActions(work, true));
      } catch (error) { message(box, error); }
      finally { registering = false; field.disabled = false; if (control.isConnected) refresh(); }
    }, 'primary');
    for (const entry of entries) {
      if (entry.error) {
        preview.append(el('p', { class: 'error' }, entry.name + ' — ' + entry.error));
        continue;
      }
      const options = { '': '番号を選ぶ', ...Object.fromEntries(work.designs.map(item =>
        [item.number, item.number + ' ' + (item.phrase || '') + (item.complete ? '' : '（設計未完成）')])) };
      const number = select(entry.name + ' の割り当て番号', 'number', options, entry.number);
      entry.label = note('');
      number.addEventListener('change', event => { entry.number = event.target.value; refresh(); });
      preview.append(card(heading(entry.name), el('img', { class: 'image-checker image-thumb', src: runtime.url(entry.processed.png), alt: entry.name }),
        number, entry.label, ...entry.processed.result.warnings.map(text => el('p', { class: 'error' }, text))));
    }
    preview.append(status, confirm);
    result.textContent = files.length + '件の読み込みが完了しました。' +
      (entries.length !== assignments.length ? '読み込めなかったファイルは登録されません。' : '');
    refresh();
  }
  return [title('バラ画像を追加・差し替え'), card(
    note('001.png、01.png、1.png のような名前は番号を自動で割り当てます。別の名前は登録前に番号を選べます。'),
    note('未登録の番号には追加します。登録済みの番号を選ぶと、元の画像を差し替えて確認状態を未確認に戻します。'),
    labeled('バラ画像を選ぶ（複数可）', field), button('選んだ画像の判定を再試行する', inspect), result, box), preview, next];
}
