import { routes } from './router.mjs';
import { el, link, title, heading, note, card, actions, button, labeled, errorBox, message, primary, select, copyText } from './ui.mjs';
import { settingsFor } from './production.mjs';
import { consultationBox } from './consultation.mjs';
import { imageProcessor } from './image-client.mjs';
import { bytesText, publication, languages, textChecks, readListingJSON, listingPrompt, tagSuggestions,
  listingPatch, stampCategories, limits, loadTagCategories, withTagDrafts, submissionKey, listingFilename, salesText, handoffLines, accessoryRequest, submissionCheck } from './submission.mjs';

function saveFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = el('a', { href: url, download: filename });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const textBlob = text => new Blob([text], { type: 'text/plain;charset=utf-8' });

function metricList(images) {
  return el('ul', { class: 'stack' }, images.map(({ name, metrics: m, error }) =>
    el('li', {}, el('strong', {}, name), note(!m ? error : m.width + '×' + m.height + 'px・' + bytesText(m.bytes)
      + '・' + (m.dpi?.toFixed(2) ?? '未記録') + 'dpi・' + (m.rgb ? 'RGB' : 'RGB以外')
      + '・余白（上／右／下／左）' + (m.margins?.join('／') ?? '測定不可') + 'px'))));
}

export function submissionView(work, commands, runtime) {
  const current = () => commands.getWork(work.id);
  const status = el('p', { role: 'status' });
  const box = errorBox();
  const reportArea = el('div');
  const previews = el('div', { class: 'image-grid' });
  const recommendationPreview = el('div', { class: 'image-grid' });
  const reason = note('');
  const actionResult = el('p', { role: 'status' });
  const settings = el('fieldset', { class: 'submission-controls' });
  let candidate = commands.getSubmission(work.id);
  let busy = false;
  let selectionSequence = 0;
  const accessoryFields = [];
  function drawControls() {
    const observed = current();
    const report = observed.finalCheck;
    const fresh = report?.key === submissionKey(observed);
    const present = !!candidate?.zip && candidate.report.key === submissionKey(observed)
      && candidate.report.checks.every(check => check.pass);
    const passed = fresh && report.checks.every(check => check.pass);
    const failed = fresh ? report.checks.filter(check => !check.pass).map(check => check.label) : [];
    reason.textContent = busy ? '最終チェックの完了を待っています。'
      : !fresh ? (report ? '画像または設定が変更されました。再チェックが必要です。' : '最終チェックを実行してください。')
        : !passed ? '未完了 — ' + failed.join('、') : !present ? '合格済みです。ZIPファイルをこの画面で再生成してください。'
          : 'すべて合格しました。提出用ZIPを保存できます。';
    download.disabled = busy || !passed || !present;
    bundle.disabled = download.disabled;
    checkButton.disabled = busy;
    settings.disabled = busy;
    reportArea.replaceChildren();
    if (report) {
      const attention = report.checks.filter(check => !check.pass || check.advisory);
      const passed = report.checks.filter(check => check.pass && !check.advisory);
      const guidance = {
        '枚数': ['足りない番号の画像を登録してください。', routes.loose(work)],
        '重複': ['重なっている番号の画像を差し替えてください。', routes.loose(work)],
        '全画像OK': ['未確認の画像を確認し、使う画像をOKにしてください。', routes.review(work)],
        '全面透明・空白': ['絵が見える画像に差し替えてください。', routes.loose(work)],
        'PNG容量': ['ノイズや細かい模様が多いと大きくなります。画像を差し替えるか、色数を減らした画像を用意してください。', routes.loose(work)],
        'ZIP容量': ['容量を下げるには、細かい模様や色数を減らした画像に差し替えてください。', routes.loose(work)],
        '公開情報': ['表示された超過分を減らし、コピーライトを半角英数字で入力してください。', routes.publication(work)],
        'タブ画像': ['上の画像選択を開き、タブの画像を選んでください。', null],
        'メイン画像': ['上の画像選択を開き、メインの画像を選んでください。', null]
      };
      const near = fresh ? report.images.filter(row => row.metrics?.bytes >= .9 * limits.png && row.metrics.bytes <= limits.png) : [];
      const zipNear = fresh && report.zipBytes >= .9 * limits[observed.type] && report.zipBytes <= limits[observed.type];
      reportArea.append(heading(fresh ? (failed.length ? '不合格 ' + failed.length + '件' : '全項目合格') : '前回の結果'),
        ...attention.map(check => {
          const [help, href] = guidance[check.label] ?? ['画像を確認して調整するか、差し替えてください。', routes.review(work)];
          const text = check.reasons.join(' ');
          const numbers = new Set([...text.matchAll(/(?:^|[^\d])(\d{2,3})(?=\.png|\s|、|$)/g)]
            .map(match => match[1].padStart(3, '0')));
          return el('details', { open: '' }, el('summary', {}, (check.advisory ? '注意' : '直すところ') + ' — ' + check.label),
            ...check.reasons.map(value => note(value.replace(/(\d+)超過/g, '半角換算であと$1文字分減らしてください'))), note(help),
            actions(href ? link('直す画面を開く', href) : button('画像を選ぶ欄を開く', () => {
              choicesPanel.open = true;
              settings.scrollIntoView({ block: 'start' });
              actionResult.textContent = '提出用の画像を選ぶ欄を開きました。';
            })),
            ...observed.designs.filter(item => item.imageId && numbers.has(item.number)).map(item =>
              link(item.number + ' の画像を調整する', routes.image(work, item.number))),
            metricList(report.images.filter(row => (row.number && numbers.has(row.number)) || text.includes(row.name))));
        }), ...near.map(row => note(row.name + ' は上限1MBに近づいています（現在 ' + bytesText(row.metrics.bytes) + '）。')),
        zipNear ? note('ZIPの容量が上限に近づいています（現在 ' + bytesText(report.zipBytes) + '）。') : null,
        note('合格した項目 — ' + passed.map(check => check.label).join('、')),
        el('details', {}, el('summary', {}, 'ZIPに入る画像と大きさ・解像度'),
          report.zipBytes === null ? null : note('ZIPの容量 ' + bytesText(report.zipBytes)), metricList(report.images)));
    }
  }
  function drawPreviews() {
    previews.replaceChildren();
    recommendationPreview.replaceChildren();
    if (!candidate || candidate.report.key !== submissionKey(current())) return;
    for (const row of candidate.records) {
      if (!row.png) continue;
      const img = el('img', { src: runtime.url(row.png), class: 'image-checker image-thumb', alt: row.name + ' の提出PNG' });
      previews.append(card(el('h3', {}, row.name), img));
      if (row.item && current().submission?.recommended?.includes(row.item.number)) {
        const featured = img.cloneNode();
        featured.alt = row.item.number + ' のおすすめ画像';
        recommendationPreview.append(card(el('h3', {}, row.item.number), featured));
      }
    }
  }
  function changed(patch) {
    commands.editSubmission(work.id, patch);
    candidate = null;
    runtime.cancel();
    runtime.clearUrls();
    drawPreviews();
    actionResult.textContent = '選んだ画像は自動保存されます。';
    drawControls();
    void previewAccessories();
  }
  async function previewAccessories() {
    const sequence = ++selectionSequence;
    for (const { key, preview, size } of accessoryFields) {
      if (!preview.isConnected || sequence !== selectionSequence) return;
      if (preview.dataset.url) runtime.release(preview.dataset.url);
      delete preview.dataset.url;
      preview.replaceChildren();
      const request = accessoryRequest(current(), key, commands.getImage);
      if (!request) continue;
      preview.append(note('画像を確認しています…'));
      try {
        const output = await runtime.run(request);
        if (!preview.isConnected || sequence !== selectionSequence) return;
        const url = runtime.url(output.png);
        preview.dataset.url = url;
        const img = el('img', { src: url, alt: key + '.png のプレビュー', class: 'image-checker',
          width: size[0], height: size[1] });
        const toggle = button('縮小表示にする', () => {
          const small = img.width === size[0];
          img.width = small ? Math.round(size[0] * .5) : size[0];
          img.height = small ? Math.round(size[1] * .5) : size[1];
          toggle.textContent = small ? '実寸表示にする' : '縮小表示にする';
        });
        preview.replaceChildren(img, note(size.join('×') + 'px'), toggle);
      } catch (error) {
        if (!preview.isConnected || sequence !== selectionSequence) return;
        preview.replaceChildren(note(error.message), button('プレビューを再試行する', previewAccessories));
      }
    }
    const latest = current();
    if (candidate?.report.key === submissionKey(latest)) return;
    recommendationPreview.replaceChildren();
    for (const number of latest.submission?.recommended ?? []) {
      if (!recommendationPreview.isConnected || sequence !== selectionSequence) return;
      const item = latest.designs.find(row => row.number === number);
      const source = commands.getImage(item?.imageId);
      if (!source?.original) continue;
      try {
        const rendered = await runtime.run({ blob: source.original, type: latest.type, settings: settingsFor(item) });
        if (!recommendationPreview.isConnected || sequence !== selectionSequence) return;
        recommendationPreview.append(card(el('h3', {}, number),
          el('img', { src: runtime.url(rendered.png), class: 'image-checker image-thumb', alt: number + ' のおすすめ画像' })));
      } catch (error) {
        if (sequence === selectionSequence) recommendationPreview.append(note(number + ' — ' + error.message));
      }
    }
  }
  const registered = work.designs.filter(item => item.imageId);
  const choicesPanel = el('details', { open: '' }, el('summary', {}, '提出用の画像を選ぶ'), settings);
  const thumbs = new Map();
  const thumbnailProcessor = imageProcessor();
  function thumbnail(item) {
    const img = el('img', { class: 'choice-thumbnail image-checker', alt: item.number + ' の画像' });
    if (!thumbs.has(item.number)) thumbs.set(item.number, []);
    thumbs.get(item.number).push(img);
    return img;
  }
  async function loadThumbnails() {
    for (const item of registered) {
      if (!settings.isConnected) return;
      const source = commands.getImage(item.imageId);
      if (!source?.original) continue;
      try {
        const rendered = await thumbnailProcessor.run({ blob: source.original, type: work.type, settings: settingsFor(item), accessory: [64,64] });
        if (!settings.isConnected) return;
        const bytes = new Uint8Array(await rendered.png.arrayBuffer());
        const url = 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes));
        for (const img of thumbs.get(item.number)) img.src = url;
      } catch { for (const img of thumbs.get(item.number)) img.alt = item.number + '・画像を表示できません'; }
    }
  }
  const options = { '': '選択してください', ...Object.fromEntries(registered.map(item => [item.number, item.number + ' ' + (item.phrase || '')])) };
  function accessory(key, label, help, size) {
    const preview = el('div', { class: 'submission-accessory' });
    accessoryFields.push({ key, preview, size });
    const control = select(label, key, options, work.submission?.[key]?.number ?? '');
    control.addEventListener('change', event => changed({ [key]: event.target.value ? { number: event.target.value } : null }));
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif' });
    file.addEventListener('change', async () => {
      if (!file.files[0]) return;
      ++selectionSequence;
      runtime.cancel();
      busy = true;
      drawControls();
      message(box);
      try {
        await commands.saveSubmissionAsset(work.id, key, file.files[0], runtime);
        control.querySelector('select').value = '';
        candidate = null;
        actionResult.textContent = '専用の' + label + 'を保存しました。';
        drawPreviews();
      } catch (error) { message(box, error); }
      finally {
        busy = false;
        file.value = '';
        drawControls();
        void previewAccessories();
      }
    });
    const thumbnails = el('details', {}, el('summary', {}, label + 'を画像で選ぶ'),
      el('div', { class: 'number-grid' }, registered.map(item => el('button', {
        type: 'button', onclick: () => {
          control.querySelector('select').value = item.number;
          changed({ [key]: { number: item.number } });
        }
      }, thumbnail(item), el('span', {}, item.number)))));
    return el('section', {}, heading(label), note(help), thumbnails,
      key === 'tab' ? note('番号の画像を使わず、タブだけ別の画像にしたいときに選びます。') : null,
      control, labeled(key === 'tab' ? 'タブ専用の画像ファイルを別に用意する' : 'メイン画像の専用画像を選ぶ', file),
      button('選んだ' + label + 'を解除する', () => {
        control.querySelector('select').value = '';
        changed({ [key]: null });
      }), preview);
  }
  const recommendations = new Set(work.submission?.recommended ?? []);
  const recommendedNote = note('');
  const recommendationInputs = registered.map(item => {
    const input = el('input', { type: 'checkbox', onchange: () => {
      if (input.checked) recommendations.add(item.number);
      else recommendations.delete(item.number);
      changed({ recommended: [...recommendations].sort() });
      refreshRecommendations();
    } });
    input.checked = recommendations.has(item.number);
    return el('label', {}, thumbnail(item), item.number, input);
  });
  function refreshRecommendations() {
    recommendedNote.textContent = recommendations.size + '/4枚を選択中。' + (recommendations.size === 4 ? '入れ替えるには先に選択を外してください。' : '');
    for (const label of recommendationInputs) {
      const input = label.querySelector('input');
      input.disabled = !input.checked && recommendations.size >= 4;
    }
  }
  refreshRecommendations();
  const digits = select('スタンプZIPの連番桁数', 'digits', { 2: '2桁（01.png）', 3: '3桁（001.png）' }, work.submission?.digits ?? 2);
  digits.addEventListener('change', event => changed({ digits: Number(event.target.value) }));
  settings.append(accessory('tab', 'タブ画像', 'トーク画面のタブに表示する小さな画像です。登録済みの番号か専用画像を選びます。', [96, 74]));
  if (work.type === 'sticker') settings.append(accessory('main', 'メイン画像', 'ストアで作品を代表する画像です。登録済みの番号か専用画像を選びます。', [240, 240]),
    digits, note('8個セットは2桁の実績があります。16個以上は申請時の案内に応じて切り替えてください。'));
  settings.append(heading('おすすめ4枚'), note('作品の魅力を伝える画像を登録済みの番号から最大4枚選びます。選んだ番号は受け渡し情報に載ります。'),
    recommendedNote, el('div', { class: 'number-grid' }, recommendationInputs), recommendationPreview);
  const checkButton = button('最終チェックを実行する', async () => {
    const observed = current();
    ++selectionSequence;
    runtime.cancel();
    busy = true;
    message(box);
    actionResult.textContent = '';
    drawControls();
    try {
      candidate = await submissionCheck(observed, commands.getImage, runtime.run, globalThis.JSZip,
        text => { if (status.isConnected) status.textContent = text; }, () => status.isConnected);
      if (!status.isConnected) return;
      commands.saveFinalCheck(work.id, candidate);
      status.textContent = '最終チェックが完了しました。';
      drawPreviews();
    } catch (error) {
      status.textContent = '';
      message(box, error);
    } finally {
      busy = false;
      if (status.isConnected) {
        drawControls();
        void previewAccessories();
      }
    }
  }, 'primary');
  const download = button('提出用ZIPを保存する', () => {
    const filename = listingFilename(current(), '-LINE提出用.zip');
    saveFile(candidate.zip, filename);
    actionResult.textContent = filename + ' を作成しました。容量 ' + bytesText(candidate.zip.size) + '。保存先を確認してください。';
  }, 'primary');
  const sale = button('販売情報テキストを保存する', () => {
    const filename = listingFilename(current(), '-販売情報.txt');
    saveFile(textBlob(salesText(current())), filename);
    actionResult.textContent = filename + ' を書き出しました。';
  });
  const list = button('番号・文言・使用場面・タグの一覧を保存する', async () => {
    const filename = listingFilename(current(), '-作品一覧.txt');
    saveFile(textBlob(handoffLines(await withTagDrafts(current()))), filename);
    actionResult.textContent = filename + ' を書き出しました。';
  });
  const bundle = button('申請のお手伝い用に3点をまとめて保存する', async () => {
    try {
      const observed = current();
      const archive = new globalThis.JSZip();
      archive.file(listingFilename(observed, '-LINE提出用.zip'), await candidate.zip.arrayBuffer());
      archive.file(listingFilename(observed, '-販売情報.txt'), salesText(observed));
      archive.file(listingFilename(observed, '-作品一覧.txt'), handoffLines(await withTagDrafts(observed)));
      const filename = listingFilename(observed, '-受け渡し3点.zip');
      saveFile(await archive.generateAsync({ type: 'blob' }), filename);
      actionResult.textContent = filename + ' を書き出しました。';
    } catch { message(box, new Error('受け渡しファイルを作れませんでした。もう一度お試しください。')); }
  });
  drawControls();
  queueMicrotask(() => { if (status.isConnected) { drawPreviews(); void previewAccessories(); void loadThumbnails(); } });
  return [title('提出準備'), note('画像を選び、最終チェックを実行して提出用ZIPを保存します。'),
    actions(link('公開情報を編集する', routes.publication(work)), link('番号ごとのタグを設定する', routes.tags(work))),
    choicesPanel,
    card(heading('最終チェック'), checkButton, status, box, reportArea),
    card(heading('提出ZIPと受け渡し'), reason, actions(download, bundle),
      note('提出用ZIP、販売情報、番号とタグの一覧を1つのZIPにまとめます。'),
      note('販売情報と番号一覧は、画像の最終チェック前でも別々に保存できます。'), actions(sale, list), actionResult),
    card(heading('番号×提出PNGの対応一覧'), note('最終チェック後に、ZIPに入るファイル名と画像を確認できます。'), previews),
    actions(link('画像確認に戻る', routes.review(work)), link('作品セットに戻る', routes.work(work)))];
}

export function publicationView(series, work, commands) {
  const observed = () => publication(commands.getWork(work.id));
  const box = errorBox();
  const result = el('p', { role: 'status' });
  const counters = new Map();
  const refresh = () => textChecks(observed()).forEach(check => {
    const status = counters.get(check.label);
    status.textContent = '半角換算 ' + check.length + '/' + check.limit + (check.reasons.length ? ' — ' + check.reasons.join('、') : '');
    status.className = check.reasons.length ? 'error' : 'muted';
  });
  const controls = new Map();
  function field(label, key, language) {
    const input = el(key === 'descriptions' ? 'textarea' : 'input', { inputmode: key === 'price' ? 'numeric' : 'text' });
    input.value = language ? observed()[key][language] ?? '' : observed()[key];
    const status = el('small', {});
    if (key !== 'price') counters.set(label, status);
    controls.set(label, input);
    input.addEventListener(key === 'price' ? 'change' : 'input', () => {
      try {
        if (key === 'price' && (!/^\d+$/.test(input.value) || !Number.isSafeInteger(Number(input.value)) || Number(input.value) <= 0)) {
          throw new Error('価格は円単位の正の整数を入力してください。');
        }
        const next = language ? { ...observed()[key], [language]: input.value } : key === 'price' ? Number(input.value) : input.value;
        commands.editPublication(work.id, { [key]: next });
        message(box);
        refresh();
      } catch (error) { message(box, error); }
    });
    return el('div', {}, labeled(label, input), status);
  }
  const fields = Object.entries(languages).map(([lang, label]) => card(heading(label),
    field(label + 'タイトル', 'titles', lang), field(label + '説明文', 'descriptions', lang)));
  const extra = card(heading('販売設定'), field('価格（円）', 'price'), field('クリエイター名', 'creator'),
    field('コピーライト', 'copyright'), note('コピーライトは半角英数字のみ。価格は受け渡し情報に保存します。'));
  const categoryFields = work.type === 'sticker' ? card(heading('スタンプのカテゴリ'),
    ...Object.entries(stampCategories).map(([key, choices]) => {
      const control = select(key === 'taste' ? 'テイスト' : 'キャラクター', key,
        { '': '選択してください', ...Object.fromEntries(choices.map(value => [value, value])) }, observed().categories?.[key] ?? '');
      controls.set(key, control.querySelector('select'));
      control.addEventListener('change', event => commands.editPublication(work.id,
        { categories: { ...observed().categories, [key]: event.target.value } }));
      return control;
    })) : null;
  refresh();
  const json = el('textarea', { rows: '6', spellcheck: 'false' });
  const draftKey = 'listing:' + work.id;
  json.value = commands.getDraft(draftKey);
  json.addEventListener('input', () => commands.setDraft(draftKey, json.value));
  return [title('公開情報'), consultationBox('公開情報の相談文', listingPrompt(series, work)),
    card(heading('ChatGPTの登録用JSONを取り込む'), note('相談の答えに含まれる文章を貼り付けます。以前のタイトルだけの形式も使えます。'),
      labeled('登録用JSON', json), button('ChatGPTの答えを取り込む', () => {
        try {
          const data = readListingJSON(json.value, work);
          const patch = listingPatch(data, observed());
          commands.editPublication(work.id, patch);
          for (const [key, label] of Object.entries(languages)) {
            controls.get(label + 'タイトル').value = patch.titles[key] ?? '';
            controls.get(label + '説明文').value = patch.descriptions[key] ?? '';
          }
          for (const key of Object.keys(stampCategories)) if (controls.has(key)) controls.get(key).value = patch.categories[key] ?? '';
          commands.setDraft(draftKey, '');
          json.value = '';
          refresh();
          message(box);
          result.textContent = Object.keys(data).some(key => key.startsWith('description'))
            ? 'タイトル・説明文と、答えに含まれるカテゴリを反映しました。'
            : '答えに含まれるタイトルとカテゴリを反映しました。';
        } catch (error) { message(box, error); }
      }, 'primary'), result, box),
    heading('直接入力する（予備）'), ...fields, extra, categoryFields, actions(link('提出準備に戻る', routes.submission(work)))];
}

export function tagsView(work, commands) {
  const container = el('div');
  const result = el('p', { role: 'status' });
  const box = errorBox();
  const number = select('タグを設定する番号', 'number', Object.fromEntries(work.designs.map(item =>
    [item.number, item.number + ' ' + item.phrase])), work.designs[0].number);
  let categories;
  let categoryIndex = '0';
  let query = '';
  function draw() {
    const item = commands.getWork(work.id).designs.find(row => row.number === number.querySelector('select').value);
    if (!categories || !item) return;
    const tags = new Set(item.tags ?? tagSuggestions(item, categories).slice(0, 9));
    function update(tag, checked) {
      if (checked && tags.size >= 9) {
        message(box, new Error('タグは9個までです。入れ替えるには先に選択を外してください。'));
        draw();
        return;
      }
      if (checked) tags.add(tag); else tags.delete(tag);
      commands.saveTags(work.id, item.number, [...tags]);
      result.textContent = item.number + ' のタグを ' + tags.size + ' 個に更新しました。';
      message(box);
      draw();
    }
    function tagList(values) {
      return el('div', { class: 'tag-list' }, values.map(tag => {
        const input = el('input', { type: 'checkbox', onchange: () => update(tag, input.checked) });
        input.checked = tags.has(tag);
        return labeled(tag, input);
      }));
    }
    const suggestions = tagSuggestions(item, categories).filter(tag => !tags.has(tag));
    const selector = select('タグカテゴリ', 'category', Object.fromEntries(categories.map((category, i) => [i, category.name])), categoryIndex);
    selector.addEventListener('change', event => { categoryIndex = event.target.value; draw(); });
    const search = el('input', { type: 'search', onchange: event => { query = event.target.value; draw(); } });
    search.value = query;
    const categoryOpen = container.querySelector('details')?.open;
    const category = categories[Number(categoryIndex)];
    const visible = [...new Set(category.tags)].filter(tag => !tags.has(tag) && tag.includes(query));
    container.replaceChildren(note('候補のもと：文言「' + (item.phrase || '未入力') + '」／場面「' + (item.usageScene || '未入力') + '」'),
      heading('選択中 ' + tags.size + '/9'), tagList([...tags]),
      heading('文言と使用場面からの候補'), suggestions.length ? tagList(suggestions) : note('一致する候補がありません。カテゴリから探せます。'),
      button('この番号の下書きを保存する', () => {
        commands.saveTags(work.id, item.number, [...tags]);
        result.textContent = item.number + ' のタグを保存しました。';
      }),
      el('details', categoryOpen ? { open: '' } : {}, el('summary', {}, 'カテゴリから探す'), selector, labeled('カテゴリ内のタグを検索', search),
        visible.length ? tagList(visible) : note('一致するタグがありません。')));
  }
  number.addEventListener('change', draw);
  async function load() {
    container.replaceChildren(note('公式タグ一覧を読み込んでいます…'));
    try {
      categories = await loadTagCategories();
      draw();
    } catch {
      container.replaceChildren(note('タグ一覧を読み込めませんでした。'), button('タグ一覧を再読み込みする', load));
    }
  }
  void load();
  return [title('タグ設定'), note('申請のお手伝いに渡す下書きです。確認しなくてもお手伝いは進みます。自分で申請する場合は、入力の下準備に使えます。各番号9個までです。'),
    button('候補を計算して全番号に使う', () => {
      if (!categories) { result.textContent = 'タグ一覧の読み込みを待ってください。'; return; }
      if (!window.confirm('各番号の文言と使用場面から候補を計算し、今のタグを置き換えますか？')) {
        result.textContent = '今のタグを残しました。'; return;
      }
      const drafts = new Map(commands.getWork(work.id).designs.map(item => [item.number, tagSuggestions(item, categories).slice(0, 9)]));
      commands.applyTagDrafts(work.id, drafts);
      result.textContent = '全番号のタグを更新しました。';
      draw();
    }),
    number, result, box, container, actions(link('提出準備に戻る', routes.submission(work)))];
}
