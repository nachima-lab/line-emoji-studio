import { textSides } from './recommendations.mjs';
import { transparencyModes, seriesFields, designFields, uuid, textModes, letteringMark } from './model.mjs';
import { designLabels, designDocument, differences, defaultImportSelection, parseSeriesPaste, hasDesign, referenceLabels, referenceValues } from './design.mjs';
import { routes } from './router.mjs';
import { el, link, title, heading, note, card, actions, button, labeled, errorBox, message, primary, formFields, copyText } from './ui.mjs';

const format = value => typeof value === 'boolean' ? (value ? 'オン' : 'オフ') : value || '（未入力）';
function changeItem(change, labels, values) {
  const display = value => change.key === 'transparencyMode' && value ? transparencyModes[value]
    : change.key === 'backgroundColor' && value ? value.name + '（' + value.hex + '）'
    : change.key === 'textRecommendations' && value
    ? [value.font, value.direction && (value.direction === 'vertical' ? '縦書き' : '横書き'),
      value.side && '配置 ' + textSides[value.side], ...value.textColors.map(c => '文字色 ' + c.name + ' ' + c.hex),
      ...value.outlineColors.map(c => '縁色 ' + c.name + (c.hex ? ' ' + c.hex : ''))].filter(Boolean).join('、')
    : format(values?.[change.key]?.[value] ?? value);
  return el('li', {}, el('strong', {}, labels[change.key] ?? change.key),
    el('div', { class: 'diff-value' }, '変更前 — ' + display(change.from)),
    el('div', { class: 'diff-value' }, '変更後 — ' + display(change.to)));
}
function choices(changes, group, labels, keeps, values) {
  return el('ul', { class: 'stack' }, changes.map(change => {
    const node = changeItem(change, labels, values);
    const key = group + ':' + change.key;
    const select = el('select', { onchange: event => {
      if (event.target.value === 'keep') keeps.add(key);
      else keeps.delete(key);
    } }, el('option', { value: 'apply' }, '反映する'), el('option', { value: 'keep' }, '今の内容を保持する'));
    if (keeps.has(key)) select.value = 'keep';
    node.append(labeled((labels[change.key] ?? change.key) + 'の反映方法', select));
    return node;
  }));
}

export function seriesPaste(key, getValues, apply, commands, importWork) {
  const field = el('textarea', { rows: '5', autocapitalize: 'off', spellcheck: 'false' });
  const box = errorBox();
  const result = el('p', { role: 'status' });
  const preview = el('div');
  bindDraft(field, key, commands, () => preview.replaceChildren());
  return el('details', {}, el('summary', {}, 'ChatGPTの答えを取り込む'),
    note('JSON、または「シリーズ名：名前」のように欄名を付けたテキストを貼り付けます。含まれる欄だけを反映できます。'),
    labeled('相談の答えを貼り付ける', field),
    importWork ? note('企画相談で作った設計JSONは、シリーズと作品セットを一緒に作れます。') : null,
    importWork ? button('設計JSONからシリーズと作品セットを作る', async event => {
      const control = event.currentTarget;
      control.disabled = true;
      message(box);
      try {
        await importWork(field.value);
        commands.setDraft(key, '');
      } catch (error) { message(box, error); }
      finally { control.disabled = false; }
    }) : null,
    button('決めごとの変更を確認する', () => {
      preview.replaceChildren();
      message(box);
      result.textContent = '';
      try {
        const proposed = parseSeriesPaste(field.value);
        const before = getValues();
        if (Object.hasOwn(proposed, 'name') && !proposed.name.trim()) throw new Error('シリーズ名を入力してください。');
        const diff = differences(before, proposed);
        if (!diff.length) { result.textContent = '決めごとに変更はありません。'; return; }
        preview.append(el('ul', { class: 'stack' }, diff.map(change => changeItem(change, seriesFields))),
          button('相談で決めた内容を反映する', () => {
            try {
              if (diff.some(({key}) => getValues()[key] !== before[key])) {
                throw new Error('確認後に入力が変わりました。差分をもう一度確認してください。');
              }
              apply(Object.fromEntries(diff.map(({ key, to }) => [key, to])));
              commands.setDraft(key, '');
              field.value = '';
              preview.replaceChildren();
              result.textContent = diff.length + '項目を入力欄に反映しました。';
              message(box);
            } catch (error) { message(box, error); }
          }, 'primary'));
      } catch (error) { message(box, error); }
    }), box, result, preview);
}

function bindDraft(field, key, commands, changed) {
  field.value = commands.getDraft(key);
  field.addEventListener('input', () => {
    commands.setDraft(key, field.value);
    changed();
  });
}

export function itemEditor(work, item, commands) {
  const result = el('p', { role: 'status' });
  const box = errorBox();
  const history = el('div');
  function showHistory(current) {
    history.replaceChildren(...[...(current.history ?? [])].reverse().map(entry => {
      if (!Array.isArray(entry.changes)) return el('pre', {}, JSON.stringify(entry, null, 2));
      const source = entry.source === 'import' ? 'JSON取込' : '手動編集';
      return el('section', {}, el('h3', {}, new Date(entry.at).toLocaleString('ja-JP') + '・' + source),
        el('ul', { class: 'stack' }, entry.changes.map(change => changeItem(change, designLabels))));
    }));
    if (!history.childNodes.length) history.append(note('変更履歴はまだありません。'));
  }
  showHistory(item);
  const inputs = formFields(Object.fromEntries(designFields.map(key => [key, designLabels[key]])), item);
  for (const label of inputs) {
    const input = label.querySelector('textarea');
    if (['mainColor', 'subColor'].includes(input.name)) {
      input.placeholder = '#E74C3C';
      input.autocapitalize = 'off';
      input.spellcheck = false;
    }
    let session = uuid();
    input.addEventListener('blur', () => { session = uuid(); });
    input.addEventListener('input', () => edit(input.name, input.value, session));
  }
  function edit(key, value, session) {
    try {
      showHistory(commands.editDesign(work.id, item.id, key, value, session));
      message(box);
      result.textContent = '変更を受け付けました。保存状態は画面上部に表示されます。';
    } catch (error) { message(box, error); }
  }
  const flags = [['complete', 'この画像の設計を完成にする'], ...(!item.textMode ? [['noText', '文字なし']] : [])].map(([key, label]) => {
    const input = el('input', { type: 'checkbox', onchange: event => edit(key, event.target.checked) });
    input.checked = !!item[key];
    return labeled(label, input);
  });
  return [title(item.number + ' の設計を編集' + letteringMark(item)), note('入力は自動保存されます。色は #E74C3C のように入力できます。'),
    card(item.textMode ? note('文字の扱い — ' + textModes[item.textMode]) : null, ...flags, ...inputs, result, box),
    el('details', {}, el('summary', {}, 'この番号の変更履歴（日時・変更前後）'), history),
    actions(link('作品セットに戻る', routes.work(work)))];
}

export function importView(work, commands, targetNumber) {
  const key = 'import:' + work.id + (targetNumber ? ':' + targetNumber : '');
  const field = el('textarea', { rows: '10', autocapitalize: 'off', spellcheck: 'false' });
  const box = errorBox();
  box.classList.add('import-result');
  box.tabIndex = -1;
  const result = el('p', { role: 'status' });
  const preview = el('section', { 'aria-label': '取込確認', class: 'import-result', tabindex: '-1' });
  const pageTitle = title('設計JSONを取り込む');
  const hint = note('');
  const file = el('input', { type: 'file', accept: '.json,application/json' });
  const fileLabel = labeled('設計JSONファイルを選ぶ', file);
  function updatePage(current) {
    const updating = hasDesign(current);
    pageTitle.textContent = targetNumber ? '設計JSONを取り込む' : '設計の追加・変更を取り込む';
    hint.textContent = updating ? '文字入れのおすすめや、変更する設計項目だけを含むJSONも取り込めます。' : '初回は全番号が必要です。空欄は「該当なし」等で入力してください。';
    fileLabel.hidden = !updating || Boolean(targetNumber);
  }
  updatePage(work);
  let inputVersion = 0;
  const check = button('内容を確認', showPreview, 'primary');
  bindDraft(field, key, commands, () => {
    inputVersion++;
    preview.replaceChildren();
    message(box);
    check.disabled = false;
  });
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    if (!selected) return;
    const version = ++inputVersion;
    preview.replaceChildren();
    message(box);
    check.disabled = true;
    try {
      const text = await selected.text();
      if (version !== inputVersion) return;
      field.value = text;
      field.dispatchEvent(new Event('input'));
    } catch {
      if (version === inputVersion) message(box, new Error('設計JSONファイルを読み込めませんでした。'));
    } finally {
      if (version === inputVersion) check.disabled = false;
      file.value = '';
    }
  });
  function showPreview() {
    let scrollTarget = preview;
    preview.replaceChildren();
    message(box);
    result.textContent = '';
    try {
      const plan = commands.previewImport(work.id, field.value, !targetNumber && hasDesign(commands.getWork(work.id)));
      const updating = !targetNumber && hasDesign(plan.work);
      if (targetNumber && (plan.groups.length !== 1 || plan.groups[0].number !== targetNumber)) {
        throw new Error(targetNumber + ' の設計だけを含むJSONを貼り付けてください。');
      }
      if (targetNumber) {
        plan.seriesChanges = [];
        plan.setChanges = [];
        plan.sharedCandidates = [];
      }
      const { keeps, selectedNumbers } = defaultImportSelection(plan, updating);
      const changedNumbers = plan.groups.filter(group => group.changes.length);
      const total = plan.seriesChanges.length + plan.setChanges.length
        + changedNumbers.reduce((sum, group) => sum + group.changes.length, 0);
      if (plan.partial && !total) {
        preview.append(note('現在の内容と同じため、反映する変更はありません。'));
        return;
      }
      const showChanges = (changes, group, labels, values) => plan.partial
        ? el('ul', { class: 'stack' }, changes.map(change => changeItem(change, labels, values)))
        : choices(changes, group, labels, keeps, values);
      const setLabels = { name: '作品セット名', textRecommendations: '文字入れのおすすめ', backgroundColor: '画像生成用の背景色', transparencyMode: '透過方式', ...referenceLabels };
      const seriesLabels = { ...seriesFields, ...referenceLabels };
      const partialSummary = [
        ...plan.seriesChanges.map(change => 'シリーズ共通の「' + seriesLabels[change.key] + '」'),
        ...plan.setChanges.map(change => '「' + setLabels[change.key] + '」'),
        ...(changedNumbers.length ? ['個別設計 ' + changedNumbers.map(group => group.number).join('、')] : [])
      ].join('、');
      const namesDiffer = keeps.size > 0;
      const seriesChoices = plan.seriesChanges.length
        ? card(heading(plan.series.settings.name ? 'シリーズの決めごとの差分' : '作品の決めごととの差分'),
          plan.series.settings.name ? note('ここで反映した決めごとはシリーズ全体に適用されます。') : null,
          showChanges(plan.seriesChanges, 'series', seriesLabels, referenceValues)) : null;
      const setChoices = plan.setChanges.length
        ? card(heading('作品セットの差分'), showChanges(plan.setChanges, 'set', setLabels, referenceValues)) : null;
      const shared = new Set();
      const sharedChoices = plan.sharedCandidates.length ? card(heading('シリーズ共通の設定に追加する（任意）'),
        note('このJSONには作品セットの設定があります。下で選ぶと、同じ値を今後のシリーズ共通設定にも使えます。選ばなくてもこのセットは制作できます。'),
        plan.siblingCount ? note('シリーズ内の他の ' + plan.siblingCount + ' セットでも、シリーズ共通の設定を使う項目に反映されます。') : null,
        ...plan.sharedCandidates.map(({ key, value }) => labeled(referenceLabels[key] + ' — ' + referenceValues[key][value],
          el('input', { type: 'checkbox', onchange: event => {
            if (event.target.checked) shared.add(key); else shared.delete(key);
          } })))) : null;
      const confirm = button('この内容で一括更新', async event => {
        if (selectedNumbers?.size === 0 && keeps.size === plan.seriesChanges.length + plan.setChanges.length) {
          result.textContent = '反映する変更が選ばれていません。';
          return;
        }
        const target = event.currentTarget;
        target.disabled = true;
        field.disabled = file.disabled = check.disabled = true;
        try {
          const saved = await commands.applyImport(plan, keeps, shared, selectedNumbers);
          preview.replaceChildren();
          updatePage(commands.getWork(work.id));
          if (saved) {
            commands.setDraft(key, '');
            if (targetNumber) commands.setDraft('image-fix:' + work.id + ':' + targetNumber, '');
            field.value = '';
          }
          const summary = plan.partial ? total + '項目を反映しました。' : updating ? selectedNumbers.size + '件の個別設計を反映しました。'
            : plan.groups.length + '件を完成扱いに更新しました。';
          const appliedRecommendations = plan.setChanges.some(change => change.key === 'textRecommendations')
            && !keeps.has('set:textRecommendations');
          result.textContent = summary + (plan.partial ? '' : (appliedRecommendations ? '文字入れのおすすめを反映しました。' : '')
            + keeps.size + '項目を保持しました。')
            + (saved ? '端末に保存しました。' : '画面上部で保存状態を確認してください。');
        } catch (error) { message(box, error); }
        finally { target.disabled = field.disabled = file.disabled = check.disabled = false; }
      }, 'primary');
      const numberDiffs = plan.groups.map(group => {
        const details = el('details', {}, el('summary', {}, group.number + ' の差分（' + group.changes.length + '項目）'));
        if (!group.changes.length) details.append(note('入力欄の差分はありません。'));
        else if (plan.partial) details.append(showChanges(group.changes, group.number, designLabels, { textMode: textModes }));
        else if (updating) {
          const toggle = el('input', { type: 'checkbox', onchange: event => {
            if (event.target.checked) selectedNumbers.add(group.number);
            else selectedNumbers.delete(group.number);
          } });
          toggle.checked = selectedNumbers.has(group.number);
          details.append(labeled(group.number + ' の設計を反映する', toggle),
            el('ul', { class: 'stack' }, group.changes.map(change => changeItem(change, designLabels, { textMode: textModes }))));
        } else details.append(choices(group.changes, group.number, designLabels, keeps, { textMode: textModes }));
        return details;
      });
      const diffs = [seriesChoices, setChoices, sharedChoices, ...numberDiffs].filter(Boolean);
      preview.append(heading('取込確認'), note([plan.series.settings.name, plan.work.name].filter(Boolean).join(' › ') + '・' + work.count + '個'),
        note(plan.partial ? partialSummary + 'を更新します。' : updating ? '差分は初期状態ですべて反映します。外したい項目がある場合は差分一覧を開いてください。'
          : plan.groups.length + '件が更新対象です。その他 ' + (work.count - plan.groups.length) + ' 件はそのまま保持されます。'),
        namesDiffer ? note('名前は初期状態で現在の名前を保持します。') : '',
        ...(updating ? [
          el('div', { class: 'import-confirm-actions' }, confirm),
          el('details', {}, el('summary', {}, '差分一覧を開く'), ...diffs)
        ] : [...diffs, confirm]));
      if (updating) confirm.focus({ preventScroll: true });
    } catch (error) {
      message(box, error);
      scrollTarget = box;
    } finally {
      if (!scrollTarget.contains(document.activeElement)) scrollTarget.focus({ preventScroll: true });
      scrollTarget.scrollIntoView({ block: 'start' });
    }
  }
  return [pageTitle, card(
    targetNumber ? note(targetNumber + ' のみ更新します。シリーズの決めごとと他の番号は保持します。') : null,
    note(work.name + '・' + work.count + '個。' + (targetNumber || !hasDesign(work) ? 'series、set、emojis を含むJSONを指定してください。' : '')),
    hint, labeled('設計JSONの貼り付け', field), fileLabel,
    check, box, result), preview,
    actions(targetNumber ? link('画像調整に戻る', routes.image(work, targetNumber)) : link('作品セットに戻る', routes.work(work)))];
}

export function exportView(series, work) {
  const result = el('p', { role: 'status' });
  const fallback = el('textarea', { readonly: '', rows: '8', 'aria-label': '手動コピー用の設計JSON' });
  fallback.hidden = true;
  const selection = new Set();
  const json = selected => JSON.stringify(designDocument(series, work, selected), null, 2);
  async function copy(selected) {
    const text = json(selected);
    fallback.hidden = await copyText(text, result);
    if (!fallback.hidden) {
      fallback.value = text;
      fallback.focus();
      fallback.select();
    }
  }
  const partial = button('選んだ番号のJSONをコピー', () => copy(selection));
  partial.disabled = true;
  const selectionNote = note('番号を1件以上選択してください。');
  const items = work.designs.map(item => labeled(item.number, el('input', { type: 'checkbox', onchange: event => {
    if (event.target.checked) selection.add(item.number);
    else selection.delete(item.number);
    partial.disabled = !selection.size;
    selectionNote.textContent = selection.size ? selection.size + '件を選択中' : '番号を1件以上選択してください。';
  } })));
  return [title('設計JSONを書き出す'), card(note('全番号の設計をChatGPTへ渡すときに使います。未入力の欄は「該当なし」で出力します。'),
    actions(button('全番号の設計JSONをコピー', () => copy(null), 'primary'),
      button('全番号の設計JSONをファイル保存', () => {
        const filename = work.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100) + '_設計.json';
        const url = URL.createObjectURL(new Blob([json(null)], { type: 'application/json' }));
        const anchor = el('a', { href: url, download: filename });
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        result.textContent = filename + ' を書き出しました。ファイルの保存先を確認してください。';
      })),
    el('details', {}, el('summary', {}, '番号を選んで部分コピー'), el('div', { class: 'number-grid' }, items), selectionNote, partial),
    result, fallback), actions(link('作品セットに戻る', routes.work(work)))];
}

export function designList(work) {
  const search = el('input', { type: 'search', placeholder: '001' });
  const panel = el('div');
  const build = items => card(heading('個別設計'), note('番号のカードを開いて設計を編集できます。画像確認は制作工程に表示しています。'),
    el('ul', { class: 'stack design-list' }, items.map(item =>
      el('li', {}, el('a', { href: routes.item(work, item.number) },
        el('span', { class: 'design-summary' }, el('strong', {}, item.number + letteringMark(item) + '　' + (item.phrase || '文言未入力')),
          el('small', {}, '設計を編集')), el('span', { class: item.complete ? 'badge complete' : 'badge' }, item.complete ? '完成' : '未完成'))))));
  const update = () => {
    const query = search.value.trim().normalize('NFKC');
    const matched = work.designs.filter(item => item.number.includes(query) || item.phrase.includes(query));
    panel.replaceChildren(matched.length ? build(matched) : note('一致する番号がありません。'));
  };
  search.addEventListener('input', update);
  update();
  return card(labeled('番号や文言で探す', search), panel);
}
