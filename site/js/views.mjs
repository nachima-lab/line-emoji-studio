import { seriesFields, kinds, specs, statuses, protagonists, referenceModes, referenceRoles } from './model.mjs';
import { routes } from './router.mjs';

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter(child => child != null));
  return node;
}
const link = (label, href, style) => el('a', style ? { href, class: style } : { href }, label);
const button = (label, fn, style = '') => el('button', { type: 'button', onclick: fn, class: style }, label);
const title = label => el('h1', {}, label);
const heading = label => el('h2', {}, label);
const note = label => el('p', { class: 'muted' }, label);
const card = (...children) => el('section', { class: 'card' }, ...children);
const actions = (...children) => el('div', { class: 'actions' }, ...children);
const labeled = (label, field) => el('label', {}, label, field);
const errorBox = () => el('p', { class: 'error', role: 'alert' });
const message = (box, error) => { box.textContent = error?.message ?? ''; };
const primary = 'button primary';
function focusLink(label, target, style) {
  return el('a', { href: '#' + target.id, class: style, onclick: event => {
    event.preventDefault();
    target.querySelector('input, textarea').focus();
  } }, label);
}
const normalize = value => value.normalize('NFKC').toLocaleLowerCase().trim();
const localizedTime = iso => new Date(iso).toLocaleString('ja-JP');

function select(label, name, choices) {
  const field = el('select', { name }, Object.entries(choices).map(([value, text]) => el('option', { value }, text)));
  return labeled(label, field);
}

function formFields(fields, values = {}) {
  return Object.entries(fields).map(([key, label]) => {
    const field = el('textarea', { name: key, rows: key === 'name' ? '1' : '2' });
    field.value = values[key] ?? '';
    if (key === 'name') field.setAttribute('aria-required', 'true');
    return labeled(label, field);
  });
}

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

export function home() {
  return [
    el('section', { class: 'card hero' }, title('LINE絵文字・スタンプ制作室'),
      el('p', {}, 'シリーズの共通設定をまとめて、作品セットごとの制作を始めましょう。'),
      actions(link('絵文字を作る', routes.series('emoji'), primary), link('スタンプを作る', routes.series('sticker'), 'button'))),
    card(heading('制作を続ける'), actions(link('作品セット一覧を開く', routes.all), link('バックアップZIPを読み込む', routes.restore)))
  ];
}

export function seriesList(type, rows, commands) {
  const search = el('input', { type: 'search', placeholder: 'シリーズ名を入力' });
  const list = el('div');
  const nameInput = formFields({ name: seriesFields.name });
  const form = submitForm('シリーズを作成する', nameInput, values => commands.addSeries(type, values));
  form.id = 'new-series';
  function filter() {
    const result = rows.filter(row => normalize(row.settings.name).includes(normalize(search.value)));
    list.replaceChildren(result.length ? el('ul', { class: 'stack' }, result.map(row =>
      el('li', {}, link(row.settings.name, routes.detail(row)), link('削除の確認へ', routes.detail(row) + '?delete', 'danger'))))
      : note('該当するシリーズがありません。検索語を変えるか、下のフォームから作成できます。'));
  }
  search.addEventListener('input', filter);
  filter();
  return [title(kinds[type] + 'シリーズ'), card(labeled('シリーズ名で検索', search), list), heading('新しいシリーズ'), form];
}

function workList(rows, emptyText) {
  const search = el('input', { type: 'search', placeholder: '作品セット名を入力' });
  const statusFilter = select('制作ステータスで絞り込む', 'status', { '': 'すべて', ...statuses });
  const status = statusFilter.querySelector('select');
  const list = el('div');
  function filter() {
    const result = rows.filter(row => normalize(row.name).includes(normalize(search.value))
      && (!status.value || row.status === status.value));
    list.replaceChildren(result.length ? el('ul', { class: 'stack' }, result.map(row =>
      el('li', {}, link(row.name, routes.work(row)), note(kinds[row.type] + '・' + statuses[row.status] + '・' + backupState(row)))))
      : note(rows.length ? '該当する作品セットがありません。検索語やステータスを変えてください。' : emptyText));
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

export function seriesDetail(series, rows, commands, confirmDelete) {
  const pageTitle = title(series.settings.name);
  const settings = el('section', { class: 'card', id: 'series-settings' }, heading('シリーズ共通設定'));
  const fields = el('div', {}, formFields(seriesFields, { ...series.settings, name: series.draftName ?? series.settings.name }));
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
      updated.textContent = '共通設定を更新しました。保存状態は画面上部で確認できます。';
    } catch (error) {
      message(box, error);
    }
  });
  if (series.draftName !== undefined) message(box, new Error('シリーズ名を入力してください。入力中の内容は復旧用に保持しています。'));
  settings.append(note('入力した変更は端末内に自動保存されます。'), fields, box, updated);

  const counts = Object.fromEntries(specs[series.type].counts.map(count => [count, count + '個']));
  const form = submitForm('作品セットを作成する', [
    labeled('作品セット名', el('input', { name: 'name', 'aria-required': 'true' })),
    select('設定個数', 'count', counts), select('主役設定', 'protagonist', protagonists),
    select('参照シート使用モード', 'referenceMode', { none: referenceModes.none, ...referenceModes }),
    select('参照画像の役割', 'referenceRole', referenceRoles)
  ], values => commands.addWork(series, { ...values, count: Number(values.count) }));
  form.id = 'new-work';

  const deletion = confirmDelete ? card(heading('シリーズ削除の確認'),
    el('p', {}, '「' + series.settings.name + '」と関連する作品セット ' + rows.length + ' 件、個別設計、端末内の関連画像を削除します。'),
    actions(button('シリーズと関連作品を削除する', async event => {
      event.target.disabled = true;
      try { await commands.removeSeries(series); } finally { event.target.disabled = false; }
    }, 'danger'), link('削除を取り消す', routes.detail(series)))) : null;

  return [pageTitle, note(kinds[series.type]), deletion,
    actions(focusLink('作品セットを作る', form, primary), focusLink('共通設定を編集する', settings, '')),
    heading('作品セット一覧'), workList(rows, '作品セットがありません。下のフォームから作成できます。'),
    heading('新しい作品セット'), form, settings,
    confirmDelete ? null : link('シリーズの削除を確認する', routes.detail(series) + '?delete', 'danger')];
}

function backupState(work) {
  if (!work.backupAt) return 'バックアップ未作成';
  if (+new Date() - Date.parse(work.backupAt) > 7 * 86400000) return 'バックアップ更新を推奨';
  return 'バックアップ作成済み';
}

const stages = [['設計', 1], ['画像制作', 2], ['画像確認', 2], ['提出データ', 3], ['公開情報', 3], ['申請準備', 4]];

export function workDetail(work, commands) {
  const info = [
    ['制作種別', kinds[work.type]], ['設定個数', work.count + '個'],
    ['制作ステータス', statuses[work.status]], ['設計の進捗', work.designs.filter(item => item.complete).length + ' / ' + work.designs.length + ' 件完成'],
    ['主役設定', protagonists[work.protagonist]], ['参照シート', referenceModes[work.referenceMode]], ['参照画像の役割', referenceRoles[work.referenceRole]]
  ];
  const backupLabel = note(backupState(work) + (work.backupAt ? '（' + localizedTime(work.backupAt) + '）' : ''));
  const result = errorBox();
  return [title(work.name), card(el('dl', {}, info.flatMap(([label, value]) => [el('dt', {}, label), el('dd', {}, value)]))),
    card(heading('制作工程'), note('次の工程は設計です。'), el('ol', { class: 'steps' },
      stages.map(([label, phase]) => el('li', {}, el('strong', {}, label), el('small', {}, ' — 未実装・Phase ' + phase + ' 対応予定'))))),
    card(heading('作品のバックアップ'), backupLabel,
      note('サイトデータの削除や端末故障に備えて、制作室用ZIPを定期的にファイルへ保存してください。LINEへの提出には使用できません。'),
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
      }, 'primary'), result, actions(link('バックアップZIPを読み込む', routes.restore)))];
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
  return [title('バックアップから複製復元'), card(labeled('制作室のバックアップZIPを選ぶ', file), preview, box)];
}

export function diagnostics(snapshot, commands) {
  const result = el('p', { role: 'status' });
  return [title('保存診断'), card(
    el('dl', {}, el('dt', {}, '保存先'), el('dd', {}, 'IndexedDB'), el('dt', {}, 'データ形式'), el('dd', {}, 'schemaVersion 1'),
      el('dt', {}, 'シリーズ / 作品 / 画像'), el('dd', {}, snapshot.series.length + ' / ' + snapshot.works.length + ' / ' + snapshot.images.length)),
    note('診断では専用のテストレコードで書き込みの中断を再現します。'),
    button('保存失敗を再現する', async event => {
      event.target.disabled = true;
      try {
        await commands.testFailure();
        result.textContent = '上部の保存状態に診断結果を表示しました。';
      } finally { event.target.disabled = false; }
    }), result,
    note('データはこのブラウザ内に保存されます。端末やブラウザを変更する場合は、作品ごとのバックアップZIPを使用してください。'))];
}
