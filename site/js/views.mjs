import { parseSeriesPaste } from './design.mjs';
import { letteringHint, letteringLabel } from './lettering-view.mjs';
import { consultationBox, consultationPrompt, newSeriesPrompt } from './consultation.mjs';
import { seriesFields, kinds, specs, statuses, protagonists, referenceModes, workReferenceRoles } from './model.mjs';
import { imageCounts } from './production.mjs';
import { routes } from './router.mjs';
import { seriesPaste, designList } from './design-views.mjs';
import { referenceSettings, referenceStatus } from './reference-views.mjs';

import { el, link, button, title, heading, note, card, actions, labeled, errorBox, message, primary, select, formFields } from './ui.mjs';
export { el } from './ui.mjs';
const normalize = value => value.normalize('NFKC').toLocaleLowerCase().trim();
const localizedTime = iso => new Date(iso).toLocaleString('ja-JP');

function submitForm(label, children, submit) {
  const box = errorBox();
  const submitButton = el('button', { class: 'primary', type: 'submit' }, label);
  const form = el('form', { class: 'card', onsubmit: async event => {
    event.preventDefault();
    message(box);
    submitButton.disabled = true;
    try {
      await submit(Object.fromEntries(new FormData(form)));
    } catch (error) {
      message(box, error);
    } finally {
      submitButton.disabled = false;
    }
  } }, children, box, submitButton);
  return form;
}

export function home(rows = []) {
  return [
    el('section', { class: 'card hero' }, title('LINE絵文字・スタンプ制作室'),
      el('p', {}, 'シリーズは、画風や世界観が共通する作品セットの集まりです。作品セットはLINEで販売する1作品分のまとまりです。'),
      actions(link('絵文字を作る', routes.series('emoji'), primary), link('スタンプを作る', routes.series('sticker'), 'button'))),
    card(heading('制作を続ける'), actions(link('申請予定を見る', routes.schedule), link('作品セット一覧を開く', routes.all), link('バックアップZIPを読み込む', routes.restore))),
    rows.length ? workList(rows, '作品セットがありません。') : null
  ];
}

export function seriesList(type, rows, commands) {
  const search = el('input', { type: 'search', placeholder: 'シリーズ名を入力' });
  const list = el('div');
  const paste = el('textarea', { rows: 5, autocapitalize: 'off', spellcheck: 'false' });
  const pasteKey = 'series-paste:' + type;
  const nameKey = 'new-series:' + type;
  const name = el('input', { type: 'text' });
  try { name.value = JSON.parse(commands.getDraft(nameKey) || '{}').name ?? ''; } catch {}
  paste.value = commands.getDraft(pasteKey);
  const nameLabel = labeled('シリーズ名', name);
  const manual = el('details', {}, el('summary', {}, 'シリーズ名を手入力する'), nameLabel);
  const newName = note('');
  function updateName() {
    let supplied;
    try { supplied = parseSeriesPaste(paste.value).name?.trim(); } catch {}
    manual.hidden = Boolean(supplied);
    if (!supplied && paste.value.trim()) manual.open = true;
    newName.textContent = supplied ? 'シリーズ名 — ' + supplied : '';
  }
  paste.addEventListener('input', () => { commands.setDraft(pasteKey, paste.value); updateName(); });
  name.addEventListener('input', () => commands.setDraft(nameKey, JSON.stringify({ name: name.value })));
  updateName();
  const consultation = el('details', { class: 'card' }, el('summary', {}, 'ChatGPTで相談して決める'),
    consultationBox('新しいシリーズの企画相談', newSeriesPrompt(type)));
  const form = submitForm('シリーズを作成する', [
    heading('ChatGPTの答えを取り込む'), labeled('相談の答えを貼り付ける', paste), newName, manual
  ], async () => {
    const input = paste.value.trim();
    if (input) {
      const values = parseSeriesPaste(input);
      const resolvedName = values.name?.trim() || name.value.trim();
      if (!resolvedName) { manual.open = true; name.focus(); throw new Error('シリーズ名を入力してください。'); }
      let data;
      try { data = JSON.parse(input.replace(/^```(?:json|text)?\s*\n([\s\S]*?)\n```$/i, '$1')); } catch {}
      if (data && (Object.hasOwn(data, 'set') || Object.hasOwn(data, 'emojis'))) {
        await commands.importNewSeries(type, JSON.stringify({ ...data, series: { ...data.series, name: resolvedName } }));
      } else await commands.addSeries(type, { ...values, name: resolvedName });
    } else {
      if (!name.value.trim()) { manual.open = true; name.focus(); }
      await commands.addSeries(type, { name: name.value });
    }
    commands.setDraft(pasteKey, '');
    commands.setDraft(nameKey, '');
  });
  form.id = 'new-series';
  const sorted = [...rows].sort((a, b) => savedOrder(a, b, 'activity'));
  let expanded = false;
  function filter() {
    const query = normalize(search.value);
    const result = sorted.filter(row => normalize(row.settings.name).includes(query));
    list.replaceChildren(result.length ? el('ul', { class: 'stack' }, visibleRows(result, expanded || Boolean(query)).map(row =>
      el('li', { class: 'list-line' }, link(row.settings.name, routes.detail(row)), link('削除', routes.detail(row) + '?delete', 'button danger'))))
      : note('該当するシリーズがありません。検索語を変えるか、下のフォームから作成できます。'));
    if (!query && !expanded && result.length > 5) list.append(button('すべて表示する', () => { expanded = true; filter(); }));
  }
  search.addEventListener('input', filter);
  filter();
  return [title(kinds[type] + 'シリーズ'), card(labeled('シリーズ名で検索', search), list), heading('新しいシリーズ'),
    consultation, form];
}

const savedOrder = (left, right, key = 'updatedAt') => (right[key] ?? right.updatedAt ?? right.createdAt ?? '')
  .localeCompare(left[key] ?? left.updatedAt ?? left.createdAt ?? '');
const visibleRows = (rows, all) => all ? rows : rows.slice(0, 5);

function workList(rows, emptyText, canDelete = false) {
  const search = el('input', { type: 'search', placeholder: '作品セット名を入力' });
  const statusFilter = select('制作ステータスで絞り込む', 'status', { '': 'すべて', ...statuses });
  const status = statusFilter.querySelector('select');
  const list = el('div');
  let expanded = false;
  const sorted = [...rows].sort((a, b) => savedOrder(a, b));
  function filter() {
    const query = normalize(search.value);
    const filtering = Boolean(query || status.value);
    const result = sorted.filter(row => normalize(row.name).includes(query) && (!status.value || row.status === status.value));
    list.replaceChildren(result.length ? el('ul', { class: 'stack' }, visibleRows(result, expanded || filtering).map(row =>
      el('li', {}, el('div', { class: 'list-line' },
        el('span', { class: 'work-name' }, el('span', { class: 'kind-badge ' + row.type }, kinds[row.type]), link(row.name, routes.work(row))),
        canDelete ? link('削除', routes.work(row) + '?delete', 'button danger') : null),
      note(statuses[row.status] + '・' + backupState(row)))))
      : note(rows.length ? '該当する作品セットがありません。検索語やステータスを変えてください。' : emptyText));
    if (!filtering && !expanded && result.length > 5) list.append(button('すべて表示する', () => { expanded = true; filter(); }));
  }
  search.addEventListener('input', filter);
  status.addEventListener('change', filter);
  filter();
  return card(labeled('作品セット名で検索', search), statusFilter, list);
}
export function allWorks(rows) {
  return [title('作品セット一覧'), actions(link('絵文字シリーズへ', routes.series('emoji')), link('スタンプシリーズへ', routes.series('sticker'))),
    workList(rows, '作品セットがありません。シリーズを開いて作品セットを作成できます。')];
}

export function seriesDetail(series, rows, commands, confirmDelete, showReference) {
  const pageTitle = title(series.settings.name);
  const settings = el('section', { class: 'card', id: 'series-settings' }, heading('シリーズの決めごと（画風・色・文字の扱い）'));
  const fields = el('div', {}, formFields(seriesFields, { ...series.settings, name: series.draftName ?? series.settings.name }, { copy: true }));
  const box = errorBox();
  const updated = el('p', { role: 'status', class: 'muted' });
  fields.addEventListener('input', event => {
    if (!event.target.matches('textarea')) return;
    try {
      commands.editSeries(series.id, event.target.name, event.target.value);
      const name = fields.querySelector('[name=name]').value;
      if (name.trim()) {
        pageTitle.textContent = name;
        message(box);
      }
      updated.textContent = '決めごとを更新しました。保存状態は画面上部で確認できます。';
    } catch (error) {
      message(box, error);
    }
  });
  if (series.draftName !== undefined) message(box, new Error('シリーズ名を入力してください。入力中の内容は復旧用に保持しています。'));
  const currentFields = () => Object.fromEntries([...fields.querySelectorAll('textarea')].map(field => [field.name, field.value]));
  const paste = seriesPaste('series-paste:' + series.id, currentFields, values => {
    commands.applySeriesSettings(series.id, values);
    for (const [key, value] of Object.entries(values)) fields.querySelector('[name=' + key + ']').value = value;
    if (Object.hasOwn(values, 'name')) {
      pageTitle.textContent = values.name;
      message(box);
    }
    updated.textContent = '決めごとを更新しました。保存状態は画面上部で確認できます。';
    refreshConsultations();
  }, commands);
  settings.append(note('入力した変更は端末内に自動保存されます。決めごとを変えても、すでに作った各番号の設計は自動では変わりません。'), fields, box, updated);

  const counts = Object.fromEntries(specs[series.type].counts.map(count => [count, count + '個']));
  const form = submitForm('作品セットを作成する', [
    labeled('作品セット名', el('input', { name: 'name', 'aria-required': 'true' })),
    select('設定個数', 'count', counts), select('中心に描くもの', 'protagonist', protagonists, 'inherit'),
    note('何を中心に描くかを指定します。'),
    select('使用する参照画像', 'referenceMode', referenceModes, 'none'),
    note('制作で参照する画像を選びます。'),
    select('参照画像でそろえるもの', 'referenceRole', workReferenceRoles, 'inherit'), note('画風またはキャラクターの特徴をそろえます。')
  ], values => commands.addWork(series, { ...values, count: Number(values.count) }));
  form.id = 'new-work';

  const deletion = confirmDelete ? card(heading('シリーズ削除の確認'),
    el('p', {}, '「' + series.settings.name + '」と関連する作品セット ' + rows.length + ' 件、個別設計、端末内の関連画像を削除します。'),
    actions(button('シリーズと関連作品を削除する', async event => {
      event.target.disabled = true;
      try { await commands.removeSeries(series); } finally { event.target.disabled = false; }
    }, 'danger'), link('削除を取り消す', routes.detail(series)))) : null;

  function consult(kind, label, contents) {
    const holder = el('div');
    const panel = el('details', {}, el('summary', {}, label), holder, contents);
    function refresh() {
      if (!panel.open) return;
      const value = consultationPrompt(kind, commands.getSeries(series.id));
      const field = holder.querySelector('textarea');
      if (field) field.value = value;
      else holder.append(consultationBox(label, value));
    }
    panel.addEventListener('toggle', refresh);
    return { panel, refresh };
  }
  const designConsult = consult('design', 'ChatGPTで相談する', paste);
  const referenceConsult = consult('reference', '参照画像を相談する', note('画像を作ったら、下の登録欄を開きます。'));
  function refreshConsultations() {
    designConsult.refresh();
    referenceConsult.refresh();
  }
  fields.addEventListener('input', refreshConsultations);
  const finished = rows.reduce((sum, row) => sum + row.designs.filter(item => item.complete).length, 0);
  return [pageTitle, note(kinds[series.type] + '・作品セット ' + rows.length + '件・設計済み ' + finished + '個'), deletion,
    heading('作品セット一覧'), note('作品セットはLINEの販売ページ1つ分のまとまりです。'),
    note(rows.length ? '作品セットを開いて制作を続けられます。' : 'ChatGPTで相談するか、作品セットを作って始めます。'),
    workList(rows, '作品セットはまだありません。', true),
    designConsult.panel, referenceConsult.panel,
    el('details', showReference ? { open: '' } : {}, el('summary', {}, 'シリーズ共通参照画像を登録する'),
      referenceSettings('series', series, commands, undefined, refreshConsultations)),
    el('details', { id: 'create-work' }, el('summary', {}, '作品セットを作る'), form),
    decisionDetails(settings),
    confirmDelete ? null : link('シリーズの削除を確認する', routes.detail(series) + '?delete', 'danger')];
}

function decisionDetails(contents) {
  const summary = el('summary', {}, '決めごとを開く');
  const panel = el('details', {}, summary, note('直接入力する（予備）'), contents);
  panel.addEventListener('toggle', () => { summary.textContent = panel.open ? '決めごとを閉じる' : '決めごとを開く'; });
  return panel;
}

export function scheduleView(rows) {
  const ordered = rows.filter(work => work.sales?.plannedDate).sort((a,b) => a.sales.plannedDate.localeCompare(b.sales.plannedDate));
  return [title('申請予定'), ordered.length ? el('ul', { class: 'stack' }, ordered.map(work =>
    el('li', {}, link(work.name, routes.work(work)), note(work.sales.plannedDate + '・' + statuses[work.status]))))
    : note('申請予定はまだありません。作品セットで予定日を選べます。')];
}

function backupState(work) {
  if (!work.backupAt) return 'バックアップ未作成';
  if (+new Date() - Date.parse(work.backupAt) > 7 * 86400000) return 'バックアップ更新を推奨';
  return 'バックアップ作成済み';
}



export function workDetail(work, series, commands, guideOpen, confirmDelete) {
  if (confirmDelete) {
    const error = errorBox();
    return [title('作品セット削除の確認'), card(
      el('p', {}, '「' + work.name + '」の個別設計、登録画像、提出準備の内容を端末から削除します。'),
      note('シリーズ「' + series.settings.name + '」と他の作品セットは残ります。'),
      actions(button('この作品セットを削除する', async event => {
        const control = event.currentTarget;
        control.disabled = true;
        try { await commands.removeWork(work, series); }
        catch (failure) { message(error, failure); }
        finally { control.disabled = false; }
      }, 'danger'), link('削除を取り消す', routes.work(work))), error)];
  }
  const info = [
    ['制作種別', kinds[work.type]], ['設定個数', work.count + '個'],
    ['設計の進捗', work.designs.filter(item => item.complete).length + ' / ' + work.designs.length + ' 件完成'],
  ];
  const backupLabel = note(backupState(work) + (work.backupAt ? '（' + localizedTime(work.backupAt) + '）' : ''));
  const result = errorBox();
  const completed = work.designs.filter(item => item.complete).length;
  const next = work.designs.find(item => !item.complete);
  const counts = imageCounts(work);
  const nextLink = next ? link(next.number + ' の設計を編集', routes.item(work, next.number), 'button')
    : counts.registered < work.count ? link('画像制作を開く', routes.production(work), primary)
      : counts.ok < work.count ? link('画像確認を開く', routes.review(work), primary)
        : link('提出準備を開く', routes.submission(work), primary);
  const state = select('作品の状態', 'status', statuses, work.status);
  const stateLabel = note('作品の状態 — ' + statuses[work.status]);
  const date = el('input', { type: 'date', onchange: event => commands.editSchedule(work.id, { plannedDate: event.target.value }) });
  date.value = work.sales?.plannedDate ?? '';
  state.addEventListener('change', event => {
    commands.editSchedule(work.id, { status: event.target.value });
    stateLabel.textContent = '作品の状態 — ' + statuses[event.target.value];
  });
  const flow = card(heading('制作の流れ'), el('ol', { class: 'steps' },
    ...[['設計をChatGPTで相談する', routes.consult(work)], ['画像制作・画像を取り込む', routes.production(work)],
      ['画像確認・完成イメージを見る', routes.review(work)], ['提出準備・最終チェックとZIP', routes.submission(work)],
      ['公開情報・販売情報を編集', routes.publication(work)]].map(([label, href]) => el('li', {}, link(label, href)))));
  const summary = el('div', { 'aria-label': '参照画像の設定状況' });
  function refreshReference() {
    summary.replaceChildren(...referenceStatus(series, commands.getWork(work.id), commands).filter(Boolean));
  }
  refreshReference();
  return [title(work.name), guideOpen ? note('参照画像を登録する欄を開きました。') : null, card(el('dl', {}, info.flatMap(([label, value]) => [el('dt', {}, label), el('dd', {}, value)])),
    stateLabel, el('p', {}, '個別設計 ' + completed + '/' + work.designs.length),
    note('設計は各番号の作り方（文言・モチーフ・構図など）です。'),
    el('p', {}, '画像 ' + counts.registered + '/' + work.count + '・OK ' + counts.ok + '/' + work.count),
    actions(link('ChatGPTで相談する', routes.consult(work), next ? primary : 'button'), nextLink)), flow,
    actions(work.designs.some(item => item.number === work.lastImageNumber && item.imageId)
      ? link('続きから再開（' + work.lastImageNumber + '）', routes.image(work, work.lastImageNumber)) : null,
      link('画像一覧を開く', routes.review(work)), link(letteringLabel, routes.lettering(work), 'button')), note(letteringHint),
    actions(link('ChatGPTの答えを取り込む', routes.import(work)),
      link('設計JSONを書き出す', routes.export(work))),
    el('details', {}, el('summary', {}, '各番号の設計を開く'), designList(work)),
    card(summary),
    el('details', { id: 'reference-settings', ...(guideOpen ? { open: '' } : {}) },
      el('summary', {}, '中心に描くもの・参照画像（このセットの設定）'),
      referenceSettings('works', work, commands, series, refreshReference)),
    el('details', {}, el('summary', {}, '作品の状態と申請予定日を変更する'), state, labeled('申請予定日', date), link('申請予定を見る', routes.schedule)),
    el('details', {}, el('summary', {}, '控えの保存'), backupLabel,
      note('サイトデータの削除や端末故障に備えて、制作室用ZIPを定期的にファイルへ保存してください。LINEへの提出には使いません。'),
      button('バックアップZIPを書き出す', async event => {
        const target = event.target;
        target.disabled = true;
        message(result);
        try {
          await commands.download(work.id);
          const current = commands.getWork(work.id);
          backupLabel.textContent = backupState(current) + '（' + localizedTime(current.backupAt) + '）';
        } catch (error) {
          message(result, error);
        } finally {
          target.disabled = false;
        }
      }), result, actions(link('バックアップZIPを読み込む', routes.restore))),
    link('作品セットを削除する', routes.work(work) + '?delete', 'button danger')];
}

export function restore(commands) {
  const file = el('input', { type: 'file', accept: '.zip,application/zip' });
  const preview = el('div', { 'aria-live': 'polite' });
  const box = errorBox();
  let generation = 0;
  file.addEventListener('change', async () => {
    const token = ++generation;
    preview.replaceChildren();
    message(box);
    if (!file.files[0]) return;
    preview.textContent = 'ZIPを検証中…';
    try {
      const source = await commands.inspect(file.files[0]);
      if (token !== generation) return;
      preview.replaceChildren(heading('復元する作品'),
        el('p', {}, source.work.name + '・' + source.work.count + '個・画像 ' + source.images.length + ' 件'),
        note('親シリーズと作品セットを新規作成します。'),
        button('確認した作品を複製復元する', async event => {
          event.target.disabled = true;
          file.disabled = true;
          message(box);
          try { await commands.restore(source); }
          catch (error) { message(box, error); }
          finally { event.target.disabled = false; file.disabled = false; }
        }, 'primary'));
    } catch (error) {
      if (token !== generation) return;
      preview.replaceChildren();
      message(box, error);
    }
  });
  return [title('バックアップから複製復元'), card(note('既存データは上書きされません。親シリーズと作品セットを複製します。'), labeled('制作室のバックアップZIPを選ぶ', file), preview, box)];
}

export function settings() {
  return [title('設定'), card(heading('診断'), note('保存の状態を調べたり、保存失敗時の操作を試したりできます。'),
    link('保存診断を開く', routes.diagnostics))];
}

export function diagnostics(snapshot, commands) {
  const result = el('p', { role: 'status' });
  const details = el('pre', {}, commands.storageDiagnostic() || '記録なし');
  const work = snapshot.works.find(row => row.designs.some(item => item.imageId));
  return [title('保存診断'), card(
    el('dl', {}, el('dt', {}, '保存先'), el('dd', {}, 'IndexedDB'), el('dt', {}, 'データ形式'), el('dd', {}, 'schemaVersion 1'),
      el('dt', {}, 'シリーズ / 作品 / 画像'), el('dd', {}, snapshot.series.length + ' / ' + snapshot.works.length + ' / ' + snapshot.images.length)),
    note('診断では専用のテストレコードで書き込みの中断を再現します。'),
    button('保存失敗を再現する', async event => {
      event.target.disabled = true;
      try {
        await commands.testFailure();
        result.textContent = '上部の保存状態に診断結果を表示しました。';
        details.textContent = commands.storageDiagnostic() || '記録なし';
      } finally { event.target.disabled = false; }
    }), result, el('details', {}, el('summary', {}, '保存エラーの詳細'), details),
    button('DBを閉じて再接続を確認する', async event => {
      const control = event.currentTarget;
      control.disabled = true;
      try {
        const count = await commands.testReconnect();
        result.textContent = 'DBに自動再接続して保存しました。再接続回数 ' + count + '回';
      } catch (error) { result.textContent = error.message; }
      finally { control.disabled = false; }
    }),
    heading('画像判定の診断'),
    work ? button('画像判定の失敗を再現する', () => commands.simulateImageError(work))
      : note('作品セットに画像を登録すると、判定失敗を再現できます。'),
    note('データはこのブラウザ内に保存されます。端末やブラウザを変更する場合は、作品ごとのバックアップZIPを使用してください。'))];
}
