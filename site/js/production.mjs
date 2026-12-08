import { createImage, designFields, now, protagonists, requireValue, seriesFields } from './model.mjs';
import { designLabels } from './design.mjs';

export const reviewLabels = { pending: '未確認', ok: 'OK', fix: '要修正' };
export const imageCounts = work => ({
  registered: work.designs.filter(item => item.imageId).length,
  ok: work.designs.filter(item => item.imageId && item.imageReview === 'ok').length
});
export const defaultFrame = { scale: 1, x: 0, y: 0, threshold: 242, transparent: true };
export const settingsFor = item => ({ ...defaultFrame, ...item.imageProduction?.settings });

export function batchFor(work, count = work.imageBatch?.count ?? 8, next = false) {
  const complete = work.designs.filter(item => item.complete);
  const eligible = complete.filter(item => !item.imageId);
  const retained = work.imageBatch?.numbers ?? [];
  const targets = !next && retained.length && retained.every(number => complete.some(item => item.number === number))
    ? retained : (eligible.length ? eligible : complete).slice(0, count).map(item => item.number);
  const cols = Math.min(4, targets.length || 1);
  return { count, numbers: targets,
    cols: work.imageBatch?.cols ?? cols,
    rows: work.imageBatch?.rows ?? Math.max(1, Math.ceil(targets.length / cols)) };
}

export function imagePrompt(series, work, numbers, layout, corrections = false) {
  const role = work.protagonist === 'inherit' ? series.protagonist : work.protagonist;
  const reference = work.referenceMode === 'none' ? '参照シートは使用しません。'
    : '指定の参照シート（' + ({ series: 'シリーズ共通', work: 'セット専用', both: 'シリーズ共通とセット専用' }[work.referenceMode] ?? '共通') +
      '）を別途添付します。' + (work.referenceRole === 'character' ? 'キャラクターの特徴を固定してください。' : '画風をそろえてください。');
  const header = [corrections ? '次の番号の画像を作り直してください。' : 'LINE用の画像を生成してください。',
    layout.cols + '列×' + layout.rows + '行。左上から右へ、次の行へ進み、指定番号の順に配置してください。',
    '均等なセルのシート1枚とし、背景は白。セルの外にはみ出さず、番号ラベルやグリッド線は描かないでください。余るセルは無地の白にしてください。',
    work.type === 'emoji' ? '絵文字は余白なし寄りで、セルの画像いっぱいに描いてください。' : 'スタンプは周囲に約10pxの余白を空けてください。',
    '主役 — ' + (protagonists[role] ?? '未設定'), 'キャラクター基本設計 — ' + (series.characterDesign?.text || '未設定'), reference,
    ...Object.entries(seriesFields).map(([key, label]) => label + ' — ' + (series.settings[key] || '未設定'))];
  return [...header, ...numbers.map(number => {
    const item = work.designs.find(row => row.number === number);
    if (!item) return '';
    return ['\n' + number + (item.complete ? '' : '（設計未完成）'),
      ...designFields.map(key => designLabels[key] + ' — ' + (item[key] || '未設定')),
      ...(item.noText ? ['文字は描かないでください。'] : []),
      ...(corrections && item.imageProduction?.result?.warnings?.length
        ? ['修正箇所 — ' + item.imageProduction.result.warnings.join('、')] : [])].join('\n');
  })].join('\n');
}

export function numberFromFile(name, work) {
  const hit = /^(\d{1,3})(?:[_ -][^/]*)?\.[^.]+$/.exec(name);
  const number = hit?.[1].padStart(3, '0');
  return work.designs.some(item => item.number === number) ? number : '';
}

function reviewEntry(item, to, reason, timestamp) {
  return [...(item.imageProduction?.reviewHistory ?? []),
    { at: timestamp, from: item.imageReview ?? 'pending', to, reason }];
}

export function matchDuplicates(designs) {
  const matches = new Map();
  for (const item of designs) {
    const hash = item.imageProduction?.result?.hash;
    if (hash) {
      if (!matches.has(hash)) matches.set(hash, []);
      matches.get(hash).push(item.number);
    }
  }
  return designs.map(item => {
    const result = item.imageProduction?.result;
    if (!result?.hash) return item;
    const duplicates = matches.get(result.hash).filter(number => number !== item.number);
    if (JSON.stringify(result.duplicates) === JSON.stringify(duplicates)) return item;
    return { ...item, imageProduction: { ...item.imageProduction, result: { ...result, duplicates } } };
  });
}

export function registerImageRows(work, sources, assignments, origin) {
  const at = now();
  const images = sources.map(source => createImage(work.seriesId, { workId: work.id, original: source.blob,
    metadata: { name: source.name, width: source.width, height: source.height } }));
  const byNumber = new Map(assignments.map(assignment => [assignment.number, assignment]));
  requireValue(assignments.length && byNumber.size === assignments.length, '同じ番号に複数の画像を割り当てられません。');
  requireValue(assignments.every(({number, source}) => images[source] && work.designs.some(item => item.number === number)),
    'すべての画像に有効な番号を割り当ててください。');
  const replaced = new Set();
  const designs = work.designs.map(item => {
    const entry = byNumber.get(item.number);
    if (!entry) return item;
    if (item.imageId) replaced.add(item.imageId);
    return { ...item, imageId: images[entry.source].id, imageReview: 'pending',
      imageProduction: { origin: item.imageId ? 'replacement' : origin, input: origin, importedAt: at,
        sourceCrop: entry.crop, settings: { ...defaultFrame, crop: entry.crop }, result: entry.result,
        reviewHistory: reviewEntry(item, 'pending', item.imageId ? '差し替えで未確認に戻した' : '画像を登録した', at) } };
  });
  const removed = [...replaced].filter(id => !designs.some(item => item.imageId === id));
  return { work: { ...work, designs: matchDuplicates(designs), updatedAt: at, imageIds: [...work.imageIds.filter(id => !removed.includes(id)), ...images.map(image => image.id)] },
    images: [...images, ...removed.map(id => ({ id, deleted: true }))] };
}

export function reviseFrame(item, changes) {
  const settings = { ...settingsFor(item), ...changes };
  if (JSON.stringify(settings) === JSON.stringify(settingsFor(item))) return item;
  return { ...item, imageReview: 'pending', imageProduction: {
    ...item.imageProduction, settings, result: null,
    reviewHistory: item.imageReview === 'ok' || item.imageReview === 'fix'
      ? reviewEntry(item, 'pending', '画像調整で未確認に戻した', now()) : (item.imageProduction?.reviewHistory ?? [])
  } };
}

export function reviewImage(item, to, result, manual = false) {
  requireValue(item.imageId, '画像が登録されていません。');
  if (to === 'ok') {
    requireValue(!result?.blank, '全面透明または空白の画像はOKにできません。調整するか差し替えてください。');
    requireValue(result && !result.error || manual, '判定を再試行するか、画像を目視で確認してください。');
  }
  result ??= item.imageProduction?.result;
  if (item.imageReview === to && item.imageProduction?.result === result) return item;
  return { ...item, imageReview: to, imageProduction: { ...item.imageProduction, result,
    reviewHistory: reviewEntry(item, to, manual ? '画像を目視で確認した' : '確認状態を変更した', now()) } };
}
