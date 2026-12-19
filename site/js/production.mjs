import { hasMultipleCharacters } from './cast.mjs';
import { transparencyModeFor, createImage, designFields, now, protagonists, effectiveReference, letteringMark, requireValue, seriesFields } from './model.mjs';
import { designLabels } from './design.mjs';

export const reviewLabels = { pending: '未確認', ok: 'OK', fix: '要修正' };
export const imageCounts = work => ({
  registered: work.designs.filter(item => item.imageId).length,
  ok: work.designs.filter(item => item.imageId && item.imageReview === 'ok').length
});
export const defaultFrame = { scale: 1, x: 0, y: 0, threshold: 242, transparent: true };
export const importFrame = work => ({ ...defaultFrame, threshold: work.lastWhiteThreshold ?? defaultFrame.threshold });
export const settingsFor = item => ({ ...defaultFrame, ...item.imageProduction?.settings });

export function renderSettings(work, settings) {
  const mode = transparencyModeFor(work);
  if (mode === 'edge-white') return { ...settings, transparencyMode: mode };
  return mode === 'color-key' && work.backgroundColor ? { ...settings, backgroundColor: work.backgroundColor.hex,
    ...(work.backgroundFringeStrength > 0 ? { backgroundFringeStrength: work.backgroundFringeStrength } : {}) } : settings;
}

export const batchCounts = [4, 8, 12, 16, 24, 32, 40];
export const sheetCapacity = { 4: [2, 2], 8: [4, 2], 12: [4, 3], 16: [4, 4], 24: [4, 6], 32: [4, 8], 40: [5, 8] };
export function layoutFor(count) {
  const [cols, rows] = sheetCapacity[batchCounts.find(size => size >= count) ?? 40];
  return { cols, rows };
}

export function batchFor(work, count = work.imageBatch?.count ?? 8, regroup = false, single = !regroup) {
  const completed = work.designs.filter(item => item.complete);
  const saved = work.imageBatch;
  if (!regroup && (saved?.sheets?.length || ((work.previousImageBatch || work.imageBatchHistory?.length) && Array.isArray(saved?.sheets)))) return saved;
  if (!regroup && saved?.numbers?.length && saved.numbers.length <= 8
    && saved.numbers.every(number => completed.some(item => item.number === number))) {
    return { ...saved, sheets: [{ numbers: saved.numbers, cols: saved.cols, rows: saved.rows }] };
  }
  const eligible = completed.filter(item => !item.imageId).sort((a,b) => a.number.localeCompare(b.number));
  const numbers = eligible.slice(0, count === 'all' ? undefined : count).map(item => item.number);
  const sheets = [];
  const step = single ? Math.max(1, numbers.length) : 8;
  for (let i = 0; i < numbers.length; i += step) {
    const part = numbers.slice(i, i + step);
    sheets.push({ numbers: part, ...layoutFor(part.length) });
  }
  return { count, numbers, sheets, ...layoutFor(Math.min(numbers.length, step)) };
}
export const batchKey = batch => JSON.stringify([batch.numbers,
  (batch.sheets ?? [batch]).map(sheet => [sheet.numbers, sheet.cols, sheet.rows])]);

function batchHistory(work) {
  const batches = [...(work.imageBatchHistory ?? [])];
  if (work.previousImageBatch) {
    const old = work.previousImageBatch;
    batches.push(old.sheets ? old : { ...old, sheets: [{ numbers: old.numbers, cols: old.cols, rows: old.rows }] });
  }
  const unique = new Map();
  for (const batch of batches) if (!unique.has(batchKey(batch))) unique.set(batchKey(batch), batch);
  return unique;
}

export function findSavedBatch(work, key) {
  return batchHistory(work).get(key);
}

export function pastBatches(work, current = batchFor(work)) {
  const history = batchHistory(work);
  history.delete(batchKey(current));
  return [...history.values()].reverse();
}

export function replaceBatch(work, next) {
  const current = batchFor(work);
  if (batchKey(current) === batchKey(next)) {
    return current.count === next.count ? work : { ...work, imageBatch: next, updatedAt: now() };
  }
  const history = batchHistory(work);
  const key = batchKey(current);
  if ((current.numbers.length || history.size) && !history.has(key)) history.set(key, current);
  const revised = { ...work, imageBatch: next, imageBatchHistory: [...history.values()], updatedAt: now() };
  delete revised.previousImageBatch;
  return revised;
}

export function remakeBatch(numbers) {
  const ordered = [...new Set(numbers)].sort();
  const layout = ordered.length <= 4 ? { cols: ordered.length, rows: 1 } : layoutFor(ordered.length);
  return { count: 'all', remake: true, numbers: ordered, ...layout, sheets: [{ numbers: ordered, ...layout }] };
}

export function rememberBatch(work, batch) {
  const history = batchHistory(work);
  const key = batchKey(batch);
  if (!batch.numbers.length || history.get(key)?.remake) return work;
  history.set(key, batch);
  return { ...work, imageBatchHistory: [...history.values()], updatedAt: now() };
}

export function savedRemakeBatches(work) {
  return [...batchHistory(work).values()].filter(batch => batch.remake).reverse();
}

export function ungroupedFixNumbers(work) {
  const grouped = new Set(savedRemakeBatches(work).flatMap(batch => batch.numbers));
  return work.designs.filter(item => item.imageId && item.imageReview === 'fix' && !grouped.has(item.number))
    .map(item => item.number);
}

export function firstImportSheet(plan, pendingNumbers) {
  const firstPending = plan.sheets.findIndex(sheet => sheet.numbers.some(number => pendingNumbers.has(number)));
  return firstPending < 0 ? 0 : firstPending;
}

export const sheetLabel = (sheet, index) => 'シート' + (index + 1) + '（' + sheet.numbers[0] + '〜' + sheet.numbers.at(-1) + '）';
export const initialPosition = item => {
  const { scale, x, y } = settingsFor(item);
  return scale === 1 && x === 0 && y === 0;
};

export const validCompositionScale = value => Number.isFinite(value) && value >= .2 && value <= 1;
export const canShrinkImage = item => Boolean(item.imageId) && (item.imageReview ?? 'pending') === 'pending'
  && initialPosition(item) && !settingsFor(item).edgePlacement && (settingsFor(item).compositionScale ?? 1) === 1;

export const hasOutputEdge = result => Boolean(result?.edge
  || result?.warnings?.includes('提出画像の端に絵が触れています。'));

export function automaticShrink(type, result) {
  if (!hasOutputEdge(result) || result.blank || !result.margins) return null;
  const target = type === 'sticker' ? 10 : 2;
  const limits = result.margins.map((margin, side) => {
    const center = (side % 2 ? result.width : result.height) / 2;
    return margin < target ? (center - target) / (center - margin) : 1;
  });
  // Round down and leave an extra step for antialiasing at the output edge.
  return Math.max(.2, (Math.floor(100 * Math.min(...limits)) - 1) / 100);
}

const textDirections = {
  ai: '指定の文言を画像内に正確に描いてください。',
  none: '文字は描かず、表情や構図で表現してください。',
  manual: '文字は描かず、後から文字を入れる位置に十分な余白を残してください。★は目印です。画像には描かないでください。'
};
export function imagePrompt(series, work, numbers, layout, corrections = false) {
  const { protagonist, referenceRole, referenceMode } = effectiveReference(series, work);
  const multiple = hasMultipleCharacters(series, work);
  const fixedCharacter = !multiple && referenceRole.value === 'character';
  const reference = referenceMode === 'none' ? '参照画像は使用しません。'
    : '指定の参照画像（' + ({ series: 'シリーズ共通', work: 'セット専用', both: 'シリーズ共通とセット専用' }[referenceMode] ?? '共通') +
      '）を別途添付します。' + (fixedCharacter ? 'キャラクターの特徴を固定してください。' : '画風をそろえてください。');
  const mode = transparencyModeFor(work);
  const keyed = mode === 'color-key' && work.backgroundColor;
  const edgeWhite = mode === 'edge-white';
  const header = [corrections ? '次の番号の画像を作り直してください。' : 'LINE用の画像を生成してください。',
    layout.cols + '列×' + layout.rows + '行。左上から右へ、次の行へ進み、指定番号の順に配置してください。',
    (keyed ? '背景は' + work.backgroundColor.name + '（' + work.backgroundColor.hex
      + '）で全面を均一に塗ってください。この色は絵柄には使わず、白い縁や白い部分は白で描いてください。'
      : edgeWhite ? '背景は白で全面を均一に塗ってください。濃い輪郭線は途切れさせず、輪郭内の白はそのまま描いてください。'
      : '背景は全面同じ色（白または透明）にしてください。') + '各セルに余白を取り、絵同士がくっつかないようにしてください。シートの外周にも余白を取り、四隅の絵を端に寄せないでください。番号ラベル・グリッド線を描かず、余るセルは背景だけにしてください。8〜16個ずつのシートが作りやすいです。',
    work.type === 'emoji' ? '絵文字は余白なし寄りで、セルの画像いっぱいに描いてください。' : 'スタンプは周囲に約10pxの余白を空けてください。',
    '主役 — ' + (protagonists[protagonist.value] ?? '各番号の設計に従う'), 'キャラクター基本設計 — ' + (series.characterDesign?.text || '未設定'), reference,
    ...Object.entries(seriesFields).filter(([key]) => (key !== 'name' || series.settings.name) && (key !== 'background' || (!keyed && !edgeWhite)))
      .map(([key, label]) => label + ' — ' + (series.settings[key] || '未設定'))];
  if (multiple) header.push('各セルは別人として描いてください。同一人物の髪型・服装違いにしないでください。顔の輪郭、目鼻の配置、眉の形、口の大きさをセルごとに大きく変えてください。参照画像は質感・色・線・印刷感の基準であり、人物の同一性は引き継がないでください。');
  if (referenceMode !== 'none') {
    const referenceScope = fixedCharacter
      ? '画風の参照範囲は質感・色・線・印刷感です。'
      : '参照するのは画風（質感・色・線・印刷感）だけです。';
    header.push(referenceScope + '顔の向き・視線・首の角度・ポーズは、参照画像ではなく各番号の指定を優先してください。参照画像の人物の向きや視線を全セルに繰り返さないでください。');
  }
  const items = numbers.map(number => work.designs.find(row => row.number === number));
  if (items.some(item => item?.textMode)) header.push('番号ごとの文字の扱いは、共通設定や文字欄に優先します。');
  return [...header, ...items.map(item => {
    if (!item) return '';
    return ['\n' + item.number + letteringMark(item) + (item.complete ? '' : '（設計未完成）'),
      ...designFields.map(key => designLabels[key] + ' — ' + (item[key] || '未設定')),
      ...(item.textMode ? [textDirections[item.textMode]] : item.noText ? ['文字は描かないでください。'] : []),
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
        sourceCrop: entry.crop, settings: { ...importFrame(work), threshold: entry.threshold ?? importFrame(work).threshold, crop: entry.crop, ...(entry.keepLayout ? { keepLayout: true, transparent: false } : {}) }, result: entry.result,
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

export function reviewImage(item, to, result, manual = false, memo) {
  requireValue(item.imageId, '画像が登録されていません。');
  if (to === 'ok') {
    requireValue(!result?.blank, '全面透明または空白の画像はOKにできません。調整するか差し替えてください。');
    requireValue(result && !result.error || manual, '画像のチェックをやり直すか、画像を目視で確認してください。');
  }
  result ??= item.imageProduction?.result;
  if (item.imageReview === to && item.imageProduction?.result === result && memo === undefined) return item;
  return { ...item, imageReview: to, imageProduction: { ...item.imageProduction, result, ...(memo !== undefined ? { fixMemo: memo } : {}),
    reviewHistory: reviewEntry(item, to, manual ? '画像を目視で確認した' : '確認状態を変更した', now()) } };
}

export const destinations = { bottomLeft: '左下', bottomRight: '右下', topLeft: '左上', topRight: '右上', center: '中央' };

export function canPlaceImage(item, includeAdjusted = false) {
  const settings = settingsFor(item);
  const adjusted = settings.manualPosition ?? (!initialPosition(item) || Boolean(settings.edgePlacement));
  return Boolean(item.imageId) && (includeAdjusted || !adjusted);
}

export const canSelectForOK = item => Boolean(item.imageId) && (item.imageReview ?? 'pending') === 'pending';

export function placementPatch(frame, destination, settings) {
  const { artwork, width, height, w, h, fit } = frame;
  if (!artwork) return null;
  const scale = settings.compositionScale ?? 1;
  const center = destination === 'center';
  const x = center ? (width - artwork.w * scale) / 2
    : destination.endsWith('Left') ? 10 : width - 10 - artwork.w * scale;
  const y = center ? (height - artwork.h * scale) / 2
    : destination.startsWith('top') ? 10 : height - 10 - artwork.h * scale;
  const inset = (1 - scale) / 2;
  if (Math.abs(x - (width * inset + (frame.x + artwork.x) * scale)) < 1e-7
    && Math.abs(y - (height * inset + (frame.y + artwork.y) * scale)) < 1e-7) return null;
  return {
    x: ((x - width * inset) / scale - artwork.x - (width - w) / 2) / fit,
    y: ((y - height * inset) / scale - artwork.y - (height - h) / 2) / fit,
    artworkPlacement: true,
    manualPosition: !canPlaceImage({ imageId: true, imageProduction: { settings } })
  };
}

export function canBatchApprove(results) {
  return results.length > 0 && results.every(result => result && !result.error && !result.blank);
}
