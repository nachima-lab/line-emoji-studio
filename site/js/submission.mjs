import { consultationRules, contextText } from './consultation.mjs';
import { defaultFrame, renderSettings, settingsFor } from './production.mjs';
import { requireValue } from './model.mjs';

export const languages = { ja: '日本語', en: '英語', zhHant: '繁体字', th: 'タイ語' };
export const limits = { png: 1_000_000, emoji: 20_000_000, sticker: 60_000_000 };
export const bytesText = bytes => (bytes / 1_000_000).toFixed(bytes < 100_000 ? 4 : 3) + ' MB（' + bytes.toLocaleString('ja-JP') + ' バイト）';
export const publication = work => ({
  titles: {}, descriptions: {}, price: 190, creator: '', copyright: '', ...work.publication
});
export const halfWidth = text => Array.from(text ?? '').reduce((n, char) =>
  n + (/^[\x00-\x7f\uff61-\uff9f\uffa0-\uffdc\uffe8-\uffee]$/.test(char) ? 1 : 2), 0);

export function textChecks(info) {
  const fields = Object.entries(languages).flatMap(([key, label]) => [
    [label + 'タイトル', info.titles[key] ?? '', 40], [label + '説明文', info.descriptions[key] ?? '', 160]
  ]);
  fields.push(['クリエイター名', info.creator, 50], ['コピーライト', info.copyright, 50]);
  return fields.map(([label, value, limit]) => {
    const length = halfWidth(value);
    const reasons = [];
    if (length > limit) reasons.push((length - limit) + '超過');
    if (label === 'コピーライト' && value && !/^[A-Za-z0-9]+$/.test(value)) reasons.push('半角英数字以外を含みます');
    return { label, length, limit, reasons };
  });
}

export const stampCategories = {
  taste: 'カワイイ・キュート／ラブリー／カッコいい／ほんわか・癒し／方言・スラング／シュール／面白い・ネタ／挨拶／敬語・丁寧／季節・行事／吹き出し'.split('／'),
  character: '男性キャラ／女性キャラ／家族・カップル／ネコ／ウサギ／イヌ／クマ／トリ／パンダ／アザラシ／食べ物／名前・名字／その他'.split('／')
};
const listingFields = { titleTh: ['titles','th'], titleZhHant: ['titles','zhHant'],
  descriptionJa: ['descriptions','ja'], descriptionEn: ['descriptions','en'],
  descriptionTh: ['descriptions','th'], descriptionZhHant: ['descriptions','zhHant'] };

export function listingPatch(data, current) {
  const patch = { registration: data, titles: { ...current.titles, ja: data.titleJa, en: data.titleEn },
    descriptions: { ...current.descriptions }, categories: { ...current.categories } };
  for (const [key, [group, lang]] of Object.entries(listingFields)) if (Object.hasOwn(data, key)) patch[group][lang] = data[key];
  for (const key of Object.keys(stampCategories)) if (Object.hasOwn(data, key)) patch.categories[key] = data[key];
  return patch;
}

export function readListingJSON(text, work) {
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error('登録用JSONを読み取れません。コードブロックを外し、JSON本体を貼り付けてください。'); }
  const keys = ['version', 'workSetId', 'productType', 'titleEn', 'titleJa'];
  requireValue(data && typeof data === 'object' && keys.every(key => Object.hasOwn(data, key)), '指定の5項目が必要です。');
  requireValue(data.version === 1 && data.workSetId === work.id && data.productType === work.type,
    '作品ID・種別・バージョンが一致しません。この作品の指示文から作成したJSONを貼り付けてください。');
  requireValue(typeof data.titleJa === 'string' && data.titleJa.trim() && typeof data.titleEn === 'string' && data.titleEn.trim(),
    '日本語・英語のタイトルを入力してください。');
  for (const key of Object.keys(listingFields)) {
    if (!Object.hasOwn(data, key)) continue;
    requireValue(typeof data[key] === 'string', key + ' は文章で入力してください。');
    keys.push(key);
  }
  if (work.type === 'sticker') for (const [key, choices] of Object.entries(stampCategories)) {
    if (!Object.hasOwn(data, key)) continue;
    requireValue(choices.includes(data[key]), 'スタンプのカテゴリは指定された選択肢から選んでください。');
    keys.push(key);
  }
  return Object.fromEntries(keys.map(key => [key, data[key]]));
}

export function listingPrompt(series, work) {
  const list = [work.name, '設定個数 ' + work.count, '一覧件数 ' + work.designs.length,
    ...work.designs.map(item => item.number + '｜' + item.phrase + '｜' + item.usageScene)].join('\n');
  const stamp = work.type === 'sticker';
  const example = { version: 1, workSetId: work.id, productType: work.type, titleEn: '', titleJa: '',
    ...Object.fromEntries(Object.keys(listingFields).map(key => [key, ''])),
    ...(stamp ? { taste: '', character: '' } : {}) };
  return [consultationRules, contextText(series, work),
    '「正式タイトルを決める」：今の作品名は作業名です。提出する正式な販売タイトルと説明文を一緒に提案してください。作業名を販売タイトルとしてそのまま確定せず、正式タイトルと説明文の組み合わせを一度だけ確認してください。',
    'LINEストア用に日本語・英語・タイ語・繁体字のタイトルと説明文を各1つ作り、8項目を個別にコピーできる形で示してください。',
    '日本語・英語・タイ語・繁体字すべて、半角換算（半角1・全角2）でタイトル40以内、説明文160以内です。出力前に実測・照合してください。日本語説明文は実文字数80以内も併記し、超過時は修正してください。',
    ...(stamp ? ['テイストとキャラクターのカテゴリを選択肢から1つずつ選び、理由も示してください。',
      'テイスト — ' + stampCategories.taste.join('／'), 'キャラクター — ' + stampCategories.character.join('／')] : []),
    '続けて「Muse用一括コピー」を作り、4言語の販売情報と次の一覧を一字一句そのまま収録してください。', list,
    '最後に登録用JSONを以下のキーで出力してください。ID・種別・バージョンは変更しないでください。', JSON.stringify(example, null, 2)].join('\n');
}

const oneLine = value => String(value ?? '').replace(/[\r\n]+/g, ' ');
export function handoffLines(work) {
  return [oneLine(work.name), '登録数 ' + work.designs.filter(item => item.imageId).length + '/' + work.count,
    ...work.designs.map(item => [item.number, oneLine(item.phrase), oneLine(item.usageScene), (item.tags ?? []).join('、')].join('｜'))].join('\n');
}

export function salesText(work) {
  const data = publication(work);
  return [work.name, ...Object.entries(languages).flatMap(([key, label]) => [
    label + 'タイトル — ' + (data.titles[key] ?? ''), label + '説明文 — ' + (data.descriptions[key] ?? '')
  ]), '価格 — ¥' + data.price, 'クリエイター名 — ' + data.creator, 'コピーライト — ' + data.copyright,
    ...(work.type === 'sticker' ? ['テイスト — ' + (data.categories?.taste ?? ''), 'キャラクター — ' + (data.categories?.character ?? '')] : []),
    'おすすめ — ' + ((work.submission?.recommended ?? []).join('、') || '未選択')].join('\n');
}

export function tagSuggestions(item, categories) {
  const normalize = text => text.normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]/gu, '');
  const values = [item.phrase, item.usageScene].map(normalize).filter(text => text.length > 1);
  return [...new Set(categories.flatMap(category => category.tags))].map(tag => {
    const key = normalize(tag);
    return { tag, score: !key ? 0 : Math.max(0, ...values.map(text =>
      key === text ? 100 : text.includes(key) && key.length >= 2 ? 40 + key.length : key.includes(text) ? 20 : 0)) };
  }).filter(candidate => candidate.score).sort((a, b) => b.score - a.score).slice(0, 12).map(candidate => candidate.tag);
}

export function submissionKey(work) {
  return JSON.stringify(['margin-advisory', work.name, work.type, work.count, work.submission ?? {}, publication(work),
    work.designs.map(item => [item.number, item.imageId, item.imageReview, renderSettings(work, settingsFor(item))])]);
}

export function listingFilename(work, suffix) {
  return work.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 110) + suffix;
}

export async function pngMetrics(png, rendered) {
  const bytes = new Uint8Array(await png.arrayBuffer());
  const view = new DataView(bytes.buffer);
  requireValue(bytes.length >= 33 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a
    && view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452, 'PNGのヘッダーを読み取れません。');
  const width = view.getUint32(16), height = view.getUint32(20), color = bytes[25];
  let dpi = null;
  for (let i = 8; i + 12 <= bytes.length;) {
    const length = view.getUint32(i);
    if (i + 12 + length > bytes.length) break;
    if (view.getUint32(i + 4) === 0x70485973 && length === 9 && bytes[i + 16] === 1) {
      dpi = Math.min(view.getUint32(i + 8), view.getUint32(i + 12)) * .0254;
    }
    i += length + 12;
  }
  return { width, height, bytes: png.size, dpi, rgb: [2, 6].includes(color),
    transparent: color === 6 && !!rendered.transparent, margins: rendered.margins, blank: rendered.blank, hash: rendered.hash };
}

export function accessoryRequest(work, key, getImage) {
  const choice = work.submission?.[key];
  if (!choice) return null;
  const item = work.designs.find(row => row.number === choice.number);
  const image = getImage(choice.imageId ?? item?.imageId);
  if (!image?.original) return null;
  return { blob: image.original, type: work.type, settings: renderSettings(work, item ? settingsFor(item) : defaultFrame),
    ...(item ? { fromOutput: true } : {}), accessory: key === 'main' ? [240, 240] : [96, 74] };
}

export function pngFilename(work, number) {
  const digits = work.type === 'sticker' ? (work.submission?.digits === 3 ? 3 : 2) : 3;
  return String(Number(number)).padStart(digits, '0') + '.png';
}

export function measureChecks(work, records, zipBytes) {
  const issues = new Map();
  const labels = ['枚数', '重複', '全画像OK', 'PNG・透過', '書き出しサイズ', 'PNG容量', 'ZIP容量',
    '72dpi以上・RGB', '余白', 'タブ画像', ...(work.type === 'sticker' ? ['メイン画像'] : []), '全面透明・空白', '公開情報'];
  labels.forEach(label => issues.set(label, []));
  const issue = (name, text, advisory = false) => issues.get(name).push({ text, advisory });
  const regular = records.filter(row => row.item);
  const missing = work.designs.filter(item => !item.imageId).map(item => item.number);
  const unmeasured = records.filter(row => !row.metrics).map(row => row.name);
  const measured = records.length - unmeasured.length;
  const total = work.count + (work.type === 'sticker' ? 2 : 1);
  if (missing.length || regular.filter(row => row.metrics).length !== work.count) {
    issue('枚数', '登録 ' + (work.count - missing.length) + '/' + work.count + '枚。提出画像の作成 '
      + regular.filter(row => row.metrics).length + '/' + work.count + '枚。'
      + (missing.length ? '未登録 — ' + missing.join('、') : '原画と画像の生成状況を確認してください。'));
  }
  const notOK = work.designs.filter(item => item.imageReview !== 'ok').map(item => item.number);
  if (notOK.length) issue('全画像OK', 'OK ' + (work.count - notOK.length) + '/' + work.count + '枚。未確認・要修正 — ' + notOK.join('、'));
  for (const [key, label, size] of [['tab', 'タブ画像', '96×74'], ...(work.type === 'sticker' ? [['main', 'メイン画像', '240×240']] : [])]) {
    if (!records.some(row => row.key === key && row.metrics)) {
      issue(label, (work.submission?.[key] ? '選択済み。' : '未選択。') + key + '.png を生成できないため実測できません（規格 ' + size + 'px）。');
    }
  }
  const coverage = '提出画像の作成 ' + measured + '/' + total + '枚。';
  if (measured !== total) for (const name of ['PNG・透過', '書き出しサイズ', 'PNG容量', '72dpi以上・RGB', '余白', '全面透明・空白']) {
    issue(name, coverage + '生成できなかった画像は実測できません。' + (unmeasured.length ? '未計測 — ' + unmeasured.join('、') : ''));
  }
  const comparable = regular.filter(row => row.metrics?.hash).length;
  if (comparable !== work.count) issue('重複', '比較可能 ' + comparable + '/' + work.count + '枚。全番号の出力が揃うまで重複なしとは判定できません。');
  const hashes = new Map();
  for (const row of records) {
    const { name, metrics: m, item, key, error } = row;
    if (!m) {
      issue('PNG・透過', name + ' — ' + error);
      continue;
    }
    if (!m.transparent) issue('PNG・透過', name + ' — 透過ピクセルがありません。');
    if (!(m.dpi >= 72) || !m.rgb) issue('72dpi以上・RGB', name + ' — ' + (m.dpi?.toFixed(2) ?? '解像度なし') + 'dpi、' + (m.rgb ? 'RGB' : 'RGB以外'));
    const [width, height] = key === 'main' ? [240, 240] : key === 'tab' ? [96, 74] : [180, 180];
    const sizeOK = item && work.type === 'sticker'
      ? m.width > 0 && m.height > 0 && m.width <= 370 && m.height <= 320 && m.width % 2 === 0 && m.height % 2 === 0
      : m.width === width && m.height === height;
    if (!sizeOK) issue('書き出しサイズ', name + ' — ' + m.width + '×' + m.height + 'px');
    if (m.bytes > limits.png) issue('PNG容量', name + ' — ' + bytesText(m.bytes) + '。上限1MB');
    if (m.blank || !m.margins) issue('全面透明・空白', name + ' — 絵が見当たりません。');
    if (item && m.hash) {
      if (hashes.has(m.hash)) issue('重複', hashes.get(m.hash) + ' と ' + item.number + ' の出力が一致します。');
      else hashes.set(m.hash, item.number);
    }
    if (item && m.margins) {
      if (work.type === 'sticker' && Math.min(...m.margins) < 10) issue('余白', name + ' — 透明な余白の最小値が ' + Math.min(...m.margins) + 'pxです。推奨は10px以上です。', true);
      if (work.type === 'emoji' && Math.max(Math.min(m.margins[0], m.margins[2]), Math.min(m.margins[1], m.margins[3])) > 20) {
        issue('余白', name + ' — 余白が広めです。見え方を確認してください。', true);
      }
    }
  }
  if (zipBytes == null) issue('ZIP容量', coverage + '提出画像が揃っていないためZIPを生成できず、容量は実測できません（上限' + limits[work.type] / 1e6 + 'MB）。');
  else if (zipBytes > limits[work.type]) issue('ZIP容量', bytesText(zipBytes) + '。上限' + limits[work.type] / 1e6 + 'MB');
  for (const check of textChecks(publication(work))) for (const reason of check.reasons) {
    issue('公開情報', check.label + ' — ' + check.length + '/' + check.limit + '、' + reason);
  }
  return [...issues].map(([label, entries]) => ({ label, pass: entries.every(entry => entry.advisory),
    reasons: entries.map(entry => entry.text), advisory: entries.length > 0 && entries.every(entry => entry.advisory) }));
}

export async function submissionCheck(work, getImage, run, JSZip, progress, active = () => true) {
  const records = [];
  const requests = work.designs.map(item => ({
    item, name: pngFilename(work, item.number),
    request: item.imageId && getImage(item.imageId)?.original ? {
      blob: getImage(item.imageId).original, type: work.type, settings: renderSettings(work, settingsFor(item))
    } : null
  }));
  for (const key of work.type === 'sticker' ? ['tab', 'main'] : ['tab']) {
    requests.push({ key, name: key + '.png', request: accessoryRequest(work, key, getImage) });
  }
  for (const [index, row] of requests.entries()) {
    if (!active()) throw new Error('確認を中止しました。');
    progress((index + 1) + '/' + requests.length + '件 — ' + row.name);
    if (!row.request) {
      const error = row.item ? (row.item.imageId ? '原画が見つかりません。' : '画像が未登録です。')
        : work.submission?.[row.key] ? '選択した画像の原画が見つかりません。' : '画像が未選択です。';
      records.push({ name: row.name, item: row.item, key: row.key, error });
      continue;
    }
    try {
      const rendered = await run(row.request);
      records.push({ name: row.name, item: row.item, key: row.key, png: rendered.png,
        metrics: await pngMetrics(rendered.png, rendered.result) });
    } catch (error) {
      records.push({ name: row.name, item: row.item, key: row.key, error: error.message });
    }
  }
  let zip = null;
  let zipError;
  if (records.length === requests.length && records.every(row => row.metrics)) {
    if (!active()) throw new Error('確認を中止しました。');
    try {
      const archive = new JSZip();
      for (const row of records) archive.file(row.name, await row.png.arrayBuffer());
      zip = await archive.generateAsync({ type: 'blob', compression: 'STORE' }, metadata =>
        progress('ZIP容量を実測しています — ' + Math.floor(metadata.percent) + '%'));
    } catch {
      zipError = 'ZIPの作成に失敗しました。最終チェックを再試行してください。';
    }
  }
  const zipBytes = zip?.size ?? null;
  const checks = measureChecks(work, records, zipBytes);
  if (zipError) checks.find(row => row.label === 'ZIP容量').reasons = [zipError + ' ZIP容量は実測できません。'];
  return { zip, records, report: { key: submissionKey(work), at: new Date().toISOString(), zipBytes, checks,
    images: records.map(row => ({ name: row.name, number: row.item?.number, metrics: row.metrics, error: row.error })) } };
}

let tagMaster;
export function loadTagCategories() {
  tagMaster ??= fetch(new URL('../line_emoji_tag_master.json', import.meta.url)).then(response => {
    requireValue(response.ok, 'タグ一覧を読み込めませんでした。');
    return response.json();
  }).then(master => master.categories).catch(error => {
    tagMaster = undefined;
    throw error;
  });
  return tagMaster;
}

export async function withTagDrafts(work) {
  if (work.designs.every(item => Array.isArray(item.tags))) return work;
  const categories = await loadTagCategories().catch(() => null);
  if (!categories) return work;
  return { ...work, designs: work.designs.map(item => Array.isArray(item.tags) ? item
    : { ...item, tags: tagSuggestions(item, categories).slice(0, 9) }) };
}
