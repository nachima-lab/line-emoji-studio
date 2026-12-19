import { recommendations } from './recommendations.mjs';
import { transparencyModes, transparencyModeFor, createSeries, createWork, textModes, designFields, seriesFields, protagonists, referenceModes, referenceRoles, workReferenceRoles, now, requireValue } from './model.mjs';

export const designLabels = {
  phrase: '文言', motif: 'モチーフ', usageScene: '使用場面', composition: '構図',
  poseMovement: 'ポーズ・動き', expression: '表情', direction: '向き', mainColor: 'メインカラー',
  subColor: 'サブカラー', decoration: '小物・装飾', text: '文字', textPosition: '文字位置',
  textSizePolicy: '文字サイズ方針', required: '必須要素', ng: 'NG要素', priority: '最優先ポイント',
  complete: '設計完成', noText: '文字なし', textMode: '文字の扱い'
};
const seriesKeys = Object.keys(seriesFields);
const unnamedSeriesKeys = seriesKeys.filter(key => key !== 'name');
function readSeries(value) {
  const settings = readFields(value, unnamedSeriesKeys, 'series');
  if (Object.hasOwn(value, 'name')) {
    requireValue(typeof value.name === 'string', 'series：name は文字列で入力してください。');
    if (value.name.trim() && value.name.trim() !== '該当なし') settings.name = value.name;
  }
  return settings;
}
export const referenceLabels = {
  protagonist: '中心に描くもの', referenceMode: '使用する参照画像', referenceRole: '参照画像でそろえるもの'
};
export const referenceValues = { protagonist: protagonists, referenceMode: referenceModes, referenceRole: workReferenceRoles };
const seriesReferenceKeys = ['protagonist', 'referenceRole'];
const workReferenceKeys = Object.keys(referenceValues);
const referenceDefaults = { protagonist: 'inherit', referenceMode: 'none', referenceRole: 'style' };
const referenceFields = (source, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]]));

function readReferenceFields(source, keys, label) {
  const fields = referenceFields(source, keys);
  for (const [key, value] of Object.entries(fields)) {
    const options = label === 'series' && key === 'referenceRole' ? referenceRoles : referenceValues[key];
    requireValue(typeof value === 'string' && Object.hasOwn(options, value),
      label + '.' + key + '（' + referenceLabels[key] + '）は ' +
      Object.entries(options).map(([id, name]) => id + '（' + name + '）').join('／') + ' から選んでください。');
  }
  return fields;
}
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const textValue = value => value?.trim() ? value : '該当なし';
export const hasDesign = work => work.designs.some(item =>
  item.complete || item.noText || designFields.some(key => item[key]?.trim()));

function parse(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error('JSONの構文エラー — ' + error.message + '\nコードブロック（```json や ```）を外し、JSON本体を貼り付けてください。');
  }
}

function readFields(value, keys, label) {
  requireValue(record(value), label + '：項目を含むオブジェクトが必要です。');
  const errors = [];
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) errors.push(key + ' がありません');
    else if (value[key] === null) errors.push(key + ' が null です');
    else if (typeof value[key] !== 'string') errors.push(key + ' は文字列で入力してください');
    else if (!value[key].trim()) errors.push(key + ' が空文字です');
  }
  requireValue(!errors.length, errors.map(error => label + '：' + error + '。').join('\n'));
  return Object.fromEntries(keys.map(key => [key, value[key]]));
}

function readBackgroundColor(value) {
  requireValue(record(value) && typeof value.name === 'string' && value.name.trim()
    && typeof value.hex === 'string' && /^#[0-9a-f]{6}$/i.test(value.hex),
    '背景色は色名 name とカラーコード hex（#RRGGBB）で指定してください。');
  requireValue(value.hex.toUpperCase() !== '#FFFFFF', '白抜きは背景色の指定を省略してください。絵に使わない白以外の背景色を指定できます。');
  return { name: value.name.trim(), hex: value.hex.toUpperCase() };
}

function readTransparencyMode(set, work) {
  if (Object.hasOwn(set, 'transparencyMode')) {
    requireValue(typeof set.transparencyMode === 'string' && Object.hasOwn(transparencyModes, set.transparencyMode),
      '透過方式は legacy、edge-white、color-key のいずれかを指定してください。');
  }
  const backgroundColor = set.backgroundColor ?? work.backgroundColor;
  const transparencyMode = set.transparencyMode ?? work.transparencyMode;
  requireValue(transparencyModeFor({ backgroundColor, transparencyMode }) !== 'color-key' || backgroundColor,
    '背景色方式には set.backgroundColor（色名とカラーコード）が必要です。');
  return Object.hasOwn(set, 'transparencyMode') ? { transparencyMode } : {};
}

export function parseDesign(text, work) {
  const data = parse(text);
  requireValue(record(data), 'トップレベルに series、set、emojis を持つJSONを貼り付けてください。');
  const missing = ['series', 'set', 'emojis'].filter(key => !Object.hasOwn(data, key));
  requireValue(!missing.length, 'トップレベルに不足しています — ' + missing.join('、')
    + '。絵文字・スタンプとも配列キーは emojis です。');
  const count = data.set?.count;
  requireValue(Number.isInteger(count), 'set.count に現在のセットの個数を数値で指定してください。');
  requireValue(count === work.count, '個数が一致しません。現在の作品は ' + work.count + ' 個、JSONは ' + count + ' 個です。現在の個数に合わせてください。');
  const series = { ...readSeries(data.series),
    ...readReferenceFields(data.series, seriesReferenceKeys, 'series') };
  const set = { ...readFields(data.set, ['name'], 'set'), ...readReferenceFields(data.set, workReferenceKeys, 'set') };
  const suggested = recommendations(data.set.textRecommendations);
  if (suggested) set.textRecommendations = suggested;
  if (Object.hasOwn(data.set, 'backgroundColor')) set.backgroundColor = readBackgroundColor(data.set.backgroundColor);
  Object.assign(set, readTransparencyMode({ ...set, ...referenceFields(data.set, ['transparencyMode']) }, work));
  requireValue(Array.isArray(data.emojis) && data.emojis.length, 'emojis に更新する番号の配列を入れてください。');
  const existing = new Set(work.designs.map(item => item.number));
  const seen = new Set();
  const errors = [];
  const emojis = [];
  for (const [index, input] of data.emojis.entries()) {
    const number = input?.number;
    const label = typeof number === 'string' ? number : 'emojis の ' + (index + 1) + ' 件目';
    try {
      const fields = readFields(input, ['number', ...designFields], label);
      requireValue(/^\d{3}$/.test(number), label + '：番号は「001」のような3桁文字列で入力してください。');
      requireValue(+number >= 1 && +number <= work.count && existing.has(number), label + '：番号がこのセットの範囲外です。');
      requireValue(!seen.has(number), label + '：番号が重複しています。');
      if (Object.hasOwn(input, 'textMode')) {
        requireValue(typeof input.textMode === 'string' && Object.hasOwn(textModes, input.textMode),
          label + '：textMode は ai（生成AIに文字まで）、none（文字なし）、manual（自分で文字入れ）から選んでください。');
        fields.textMode = input.textMode;
      }
      seen.add(number);
      emojis.push(fields);
    } catch (error) {
      errors.push(error.message);
    }
  }
  requireValue(!errors.length, errors.join('\n') + '\n未入力の欄は「該当なし」等で入力してください。');
  const omitted = work.designs.filter(item => !seen.has(item.number)).map(item => item.number);
  requireValue(hasDesign(work) || !omitted.length, '初回取込では全番号が必要です。不足番号 — ' + omitted.join('、'));
  return { series, set: { ...set, count: work.count }, emojis };
}

function containsFields(value, keys) {
  return record(value) && keys.every(key => Object.hasOwn(value, key));
}

function partialObject(value, keys, label) {
  requireValue(record(value) && Object.keys(value).length, label + 'には項目を1つ以上入れてください。');
  for (const key of Object.keys(value)) {
    requireValue(keys.includes(key), label + 'の「' + key + '」は取り込めません。');
  }
  return value;
}

function partialRecommendations(value, current) {
  const colorKeys = ['textColors', 'outlineColors'];
  partialObject(value, ['font', 'direction', 'side', ...colorKeys], '文字入れのおすすめ');
  const normalized = recommendations(value);
  for (const [key, field] of Object.entries(value)) {
    if (colorKeys.includes(key)) {
      requireValue(Array.isArray(field), key + 'には色候補の配列を入れてください。');
      for (const row of field) partialObject(row, ['name', 'hex'], key + 'の色候補');
      requireValue(field.length === (normalized?.[key]?.length ?? 0),
        key + 'の各候補には色名 name とカラーコード hex（#RRGGBB）を入れてください。縁なしの場合は outlineColors で hex を null にできます。');
    } else {
      const hint = { font: '同梱フォントの正式名', direction: 'vertical または horizontal',
        side: 'right、left、top、bottom、center のいずれか' };
      requireValue(normalized?.[key] !== undefined, key + 'には' + hint[key] + 'を指定してください。');
    }
  }
  const merged = { textColors: [], outlineColors: [], ...current };
  for (const key of Object.keys(value)) merged[key] = normalized?.[key] ?? [];
  return merged;
}

function parsePartialDesign(data, work) {
  partialObject(data, ['series', 'set', 'emojis', 'textRecommendations'], '設計JSON');
  const series = {};
  const set = {};
  const emojis = [];
  if (Object.hasOwn(data, 'series')) {
    const values = partialObject(data.series, [...seriesKeys, ...seriesReferenceKeys], 'シリーズ共通設定');
    Object.assign(series, readFields(values, seriesKeys.filter(key => Object.hasOwn(values, key)), 'シリーズ共通設定'),
      readReferenceFields(values, seriesReferenceKeys, 'series'));
  }
  if (Object.hasOwn(data, 'set')) {
    const values = partialObject(data.set, ['name', 'count', ...workReferenceKeys, 'textRecommendations', 'backgroundColor', 'transparencyMode'], '作品セット');
    if (Object.hasOwn(values, 'backgroundColor')) set.backgroundColor = readBackgroundColor(values.backgroundColor);
    Object.assign(set, readTransparencyMode({ ...set, ...referenceFields(values, ['transparencyMode']) }, work));
    if (Object.hasOwn(values, 'count')) {
      requireValue(Number.isInteger(values.count), 'set.count は整数で入力してください。');
      requireValue(values.count === work.count, '個数が一致しません。現在の作品は ' + work.count + ' 個、JSONは ' + values.count + ' 個です。');
    }
    Object.assign(set, readFields(values, Object.hasOwn(values, 'name') ? ['name'] : [], '作品セット'),
      readReferenceFields(values, workReferenceKeys, 'set'));
  }
  const rootRecommendation = Object.hasOwn(data, 'textRecommendations');
  const setRecommendation = Object.hasOwn(data.set ?? {}, 'textRecommendations');
  requireValue(!(rootRecommendation && setRecommendation), '文字入れのおすすめは1か所だけに書いてください。');
  if (rootRecommendation || setRecommendation) {
    set.textRecommendations = partialRecommendations(
      rootRecommendation ? data.textRecommendations : data.set.textRecommendations, work.textRecommendations);
  }
  if (Object.hasOwn(data, 'emojis')) {
    requireValue(Array.isArray(data.emojis) && data.emojis.length, 'emojis に更新する番号の配列を入れてください。');
    const existing = new Set(work.designs.map(item => item.number));
    const seen = new Set();
    for (const row of data.emojis) {
      partialObject(row, ['number', ...designFields, 'textMode'], '個別設計');
      const number = row.number;
      requireValue(typeof number === 'string' && /^\d{3}$/.test(number), '個別設計の number は「001」のような3桁文字列で入力してください。');
      requireValue(existing.has(number), '番号 ' + number + ' はこの作品にありません。');
      requireValue(!seen.has(number), '番号 ' + number + ' が重複しています。');
      const keys = designFields.filter(key => Object.hasOwn(row, key));
      requireValue(keys.length || Object.hasOwn(row, 'textMode'), '番号 ' + number + ' に反映する項目がありません。');
      const fields = readFields(row, keys, number);
      if (Object.hasOwn(row, 'textMode')) {
        requireValue(typeof row.textMode === 'string' && Object.hasOwn(textModes, row.textMode),
          number + ' の textMode は ai、none、manual から選んでください。');
        fields.textMode = row.textMode;
      }
      seen.add(number);
      emojis.push({ number, ...fields });
    }
  }
  requireValue(Object.keys(series).length || Object.keys(set).length || emojis.length, '反映できる設計項目がありません。');
  return { series, set, emojis };
}

function isFullDesign(data) {
  return record(data) && !Object.hasOwn(data, 'textRecommendations') && containsFields(data.series, unnamedSeriesKeys)
    && containsFields(data.set, ['name', 'count']) && Array.isArray(data.emojis) && data.emojis.length > 0
    && data.emojis.every(item => containsFields(item, ['number', ...designFields]));
}

export function designDocument(series, work, selected = null) {
  const fields = (source, keys) => Object.fromEntries(keys.map(key => [key, textValue(source[key])]));
  return {
    series: { ...fields(series.settings, series.settings.name ? seriesKeys : unnamedSeriesKeys), ...referenceFields(series, seriesReferenceKeys) },
    set: { name: work.name, count: work.count, ...referenceFields(work, workReferenceKeys),
      ...referenceFields(work, ['transparencyMode']),
      ...(work.backgroundColor ? { backgroundColor: work.backgroundColor } : {}),
      ...(work.textRecommendations ? { textRecommendations: work.textRecommendations } : {}) },
    emojis: work.designs.filter(item => !selected || selected.has(item.number))
      .map(item => ({ number: item.number, ...fields(item, designFields), ...referenceFields(item, ['textMode']) }))
  };
}

export function differences(before, after) {
  return Object.entries(after).filter(([key, value]) => before[key] !== value)
    .map(([key, to]) => ({ key, from: before[key], to }));
}

export function appendDesignChange(item, edits, source, editSession) {
  const changes = differences(item, edits);
  if (!changes.length) return item;
  const history = [...(item.history ?? [])];
  const last = history.at(-1);
  if (editSession && last?.editSession === editSession && last.changes.length === 1 && changes.length === 1) {
    changes[0].from = history.pop().changes[0].from;
  }
  if (changes.some(change => change.from !== change.to)) {
    history.push({ at: now(), source, changes, ...(editSession ? { editSession } : {}) });
  }
  return { ...item, ...edits, history };
}

const noTextFrom = text => /^(?:文字\s*(?:なし|無し|ナシ|不要)|テキスト\s*(?:なし|無し)|no\s*text)[。.]?$/i
  .test(text.normalize('NFKC').trim());

export function previewDesign(text, series, work, { offerShared = false, allowPartial = false } = {}) {
  const data = allowPartial ? parse(text) : null;
  const partial = allowPartial && !isFullDesign(data);
  const incoming = partial ? parsePartialDesign(data, work) : parseDesign(text, work);
  const byNumber = new Map(work.designs.map(item => [item.number, item]));
  const sharedCandidates = !partial && offerShared && !hasDesign(work)
    && ['series', 'both'].includes(incoming.set.referenceMode ?? work.referenceMode)
    ? seriesReferenceKeys.filter(key => !Object.hasOwn(incoming.series, key)
      && (!series[key] || series[key] === 'inherit') && incoming.set[key] && incoming.set[key] !== 'inherit')
      .map(key => ({ key, value: incoming.set[key] })) : [];
  return {
    series, work, sharedCandidates, partial,
    seriesChanges: [
      ...differences(series.settings, referenceFields(incoming.series, seriesKeys)),
      ...differences(series, referenceFields(incoming.series, seriesReferenceKeys))
    ],
    setChanges: differences({ ...referenceDefaults, ...work }, { ...referenceFields(incoming.set, ['name', ...workReferenceKeys, 'transparencyMode']),
      ...(incoming.set.backgroundColor && JSON.stringify(incoming.set.backgroundColor) !== JSON.stringify(work.backgroundColor)
        ? { backgroundColor: incoming.set.backgroundColor } : {}),
      ...(incoming.set.textRecommendations && JSON.stringify(incoming.set.textRecommendations) !== JSON.stringify(work.textRecommendations)
        ? { textRecommendations: incoming.set.textRecommendations } : {}) }),
    groups: incoming.emojis.map(({ number, ...values }) => {
      const item = byNumber.get(number);
      const inferred = !partial && noTextFrom(values.text);
      const edits = { ...values };
      // A legacy text value declaring no text also updates the explicit flag.
      if (!partial && !values.textMode && !item.textMode && (inferred || noTextFrom(item.text))) edits.noText = inferred;
      return { number, changes: differences(item, edits) };
    })
  };
}

export function defaultImportSelection(plan, reimport) {
  if (plan.partial) return { keeps: new Set(), selectedNumbers: undefined };
  const keeps = new Set();
  if (plan.seriesChanges.some(change => change.key === 'name')) keeps.add('series:name');
  if (plan.setChanges.some(change => change.key === 'name')) keeps.add('set:name');
  const selectedNumbers = reimport
    ? new Set(plan.groups.filter(group => group.changes.length).map(group => group.number))
    : undefined;
  return { keeps, selectedNumbers };
}

export function applyDesign(plan, keeps, shared = new Set(), selectedNumbers) {
  const accepted = (changes, group) => Object.fromEntries(changes
    .filter(change => !keeps.has(group + ':' + change.key)).map(change => [change.key, change.to]));
  const groups = new Map(plan.groups.map(group => [group.number, group.changes]));
  const seriesEdits = accepted(plan.seriesChanges, 'series');
  for (const { key, value } of plan.sharedCandidates) {
    if (shared.has(key)) seriesEdits[key] = value;
  }
  let series = plan.series;
  if (Object.keys(seriesEdits).length) {
    series = { ...series, ...referenceFields(seriesEdits, seriesReferenceKeys),
      settings: { ...series.settings, ...referenceFields(seriesEdits, seriesKeys) }, updatedAt: now() };
    if (Object.hasOwn(seriesEdits, 'name')) delete series.draftName;
  }
  const designs = plan.work.designs.map(item => {
    if (!groups.has(item.number) || (selectedNumbers && !selectedNumbers.has(item.number))) return item;
    const changes = groups.get(item.number);
    const edits = accepted(changes, item.number);
    if (plan.partial || selectedNumbers) return appendDesignChange(item, edits, 'import');
    const revised = appendDesignChange(item, { ...edits, complete: true }, 'import');
    if (Object.keys(edits).length && revised.imageProduction?.fixMemo) {
      const { fixMemo, ...imageProduction } = revised.imageProduction;
      return { ...revised, imageProduction };
    }
    return revised;
  });
  const workEdits = accepted(plan.setChanges, 'set');
  const work = Object.keys(workEdits).length || designs.some((item, i) => item !== plan.work.designs[i])
    ? { ...plan.work, ...workEdits, designs, updatedAt: now() } : plan.work;
  return { series, work };
}

export function parseSeriesPaste(text) {
  const cleaned = text.trim().replace(/^```(?:json|text)?\s*\n([\s\S]*?)\n```$/i, '$1').trim();
  if (cleaned.startsWith('{') || cleaned.startsWith('[')) {
    const data = parse(cleaned);
    const values = record(data?.series) ? data.series : data;
    requireValue(record(values), '13項目を含むJSON、または「項目名：内容」のテキストを貼り付けてください。');
    const result = {};
    for (const key of seriesKeys) {
      if (!Object.hasOwn(values, key)) continue;
      requireValue(typeof values[key] === 'string', seriesFields[key] + 'は文字列で入力してください。');
      result[key] = values[key];
    }
    requireValue(Object.keys(result).length, 'シリーズの決めごとに対応する欄が見つかりません。');
    return result;
  }
  const names = new Map(Object.entries(seriesFields).flatMap(([key, label]) => [[key, key], [label, key]]));
  const values = {};
  let current;
  for (const line of cleaned.split(/\r?\n/)) {
    const plain = line.replace(/\*\*/g, '').replace(/^\s*(?:#+\s+|[-*・]\s*|\d+[.)、]\s*)?/, '');
    const [, label, value] = plain.match(/^([^：:]+)[：:]\s*(.*)$/) ?? [];
    const key = names.get(label?.trim()) ?? names.get(plain.trim());
    if (key) {
      current = key;
      values[key] = value ?? '';
    } else if (current) {
      values[current] += '\n' + line;
    }
  }
  requireValue(Object.keys(values).length, '項目が見つかりません。「シリーズ名：名前」のように13項目の欄名を付けるか、JSONを貼り付けてください。');
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]));
}

export function newSeriesDesign(text, type) {
  const data = parse(text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1'));
  const settings = readSeries(data?.series);
  const series = createSeries(type, settings, { standalone: !settings.name });
  const { name } = readFields(data?.set, ['name'], 'set');
  const work = createWork(series, { name, count: data.set.count });
  return applyDesign(previewDesign(JSON.stringify(data), series, work), new Set());
}
