import { maxBackgroundFringeStrength } from './image-pixels.mjs';
import { validCompositionScale } from './production.mjs';
import { customFontId, formats, fontPath, checkFontBytes } from './custom-fonts.mjs';
import { validateTextParts, validateTextPresets, validateRecentTextStyle, validateRecentTextColors } from './text-model.mjs';
import {
  schemaVersion, specs, statuses, protagonists, referenceModes, workReferenceRoles, designFields, textModes,
  validateSettings, requireValue, uuid, now
} from './model.mjs';

const validId = value => typeof value === 'string' && /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(value);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const strings = (value, keys) => keys.every(key => typeof value[key] === 'string');
const unique = values => new Set(values).size === values.length;
const enumValue = (values, value) => Object.hasOwn(values, value);
const originalPath = id => 'images/' + id + '/original';
const pngPath = id => 'images/' + id + '/submission.png';

export function validateManifest(data) {
  requireValue(record(data) && data.format === 'line-emoji-studio-backup', '制作室のバックアップ形式ではありません。');
  const { series, work, images } = data;
  requireValue(data.schemaVersion === schemaVersion, '対応していない schemaVersion です。');
  for (const item of [series, work]) {
    requireValue(record(item) && item.schemaVersion === schemaVersion, 'シリーズまたは作品の schemaVersion が無効です。');
    requireValue(validId(item.id) && enumValue(specs, item.type) && strings(item, ['createdAt', 'updatedAt'])
      && Array.isArray(item.imageIds) && unique(item.imageIds) && record(item.characterDesign), 'シリーズまたは作品の管理情報が不正です。');
  }
  validateSettings(series.settings, { allowUnnamed: series.settings?.name === '' });
  validateTextPresets(series.textPresets);
  validateRecentTextColors(series.recentTextColors);
  validateRecentTextColors(series.recentOutlineColors);
  if (series.customFonts !== undefined) {
    requireValue(Array.isArray(series.customFonts) && series.customFonts.every(font => record(font) && customFontId(font.id)
      && typeof font.name === 'string' && !!font.name.trim() && font.name.length <= 60 && Object.hasOwn(formats, font.format)
      && font.file === fontPath(font)) && unique(series.customFonts.map(font => font.id)), 'バックアップの追加フォント情報が不正です。');
  }
  validateRecentTextStyle(work.lastTextStyle);
  requireValue(!Object.hasOwn(work, 'backgroundFringeStrength') || (Number.isInteger(work.backgroundFringeStrength)
    && work.backgroundFringeStrength >= 0 && work.backgroundFringeStrength <= maxBackgroundFringeStrength), '背景色の取り方が不正です。');
  requireValue(!Object.hasOwn(work, 'applicationPlanned') || typeof work.applicationPlanned === 'boolean',
    '申請予定の設定が不正です。');
  requireValue(series.id === work.seriesId && work.type === series.type, '親シリーズの参照が一致しません。');
  requireValue(typeof work.name === 'string' && work.name.trim() && specs[work.type].counts.includes(work.count), '作品セット名または個数が不正です。');
  requireValue(enumValue(statuses, work.status) && enumValue(protagonists, work.protagonist)
    && enumValue(referenceModes, work.referenceMode) && enumValue(workReferenceRoles, work.referenceRole), '作品のステータスまたは参照設定が不正です。');
  requireValue(record(work.sales) && strings(work.sales, ['plannedDate', 'submittedDate', 'approvedDate', 'saleDate', 'lineItemId', 'title', 'description'])
    && Array.isArray(work.history), '販売情報または変更履歴が不正です。');
  requireValue(Array.isArray(work.designs) && work.designs.length === work.count, '個別設計の件数が一致しません。');
  requireValue(Array.isArray(images), '画像情報が不正です。');
  const ids = new Set([series.id, work.id]);
  requireValue(ids.size === 2, '内部UUIDが重複しています。');
  const byId = new Map();
  for (const image of images) {
    requireValue(record(image) && image.schemaVersion === schemaVersion && validId(image.id) && !ids.has(image.id), '画像UUIDまたは schemaVersion が不正です。');
    requireValue(image.seriesId === series.id && ['original', 'reference'].includes(image.role)
      && ((image.workId === null && series.imageIds.includes(image.id) && image.role === 'reference')
        || (image.workId === work.id && work.imageIds.includes(image.id))), '画像の所有関係が不正です。');
    requireValue(image.originalFile === originalPath(image.id) && (image.pngFile === null || image.pngFile === pngPath(image.id))
      && typeof image.originalType === 'string' && record(image.metadata)
      && (image.crop === null || record(image.crop)) && Number.isFinite(image.scale) && image.scale > 0
      && record(image.offset) && Number.isFinite(image.offset.x) && Number.isFinite(image.offset.y)
      && record(image.transparency) && ['keep', 'reset'].includes(image.replacementAdjustment)
      && typeof image.review === 'string', '画像のファイル情報または調整値が不正です。');
    ids.add(image.id);
    byId.set(image.id, image);
  }
  requireValue(series.imageIds.every(id => byId.get(id)?.workId === null)
    && work.imageIds.every(id => byId.get(id)?.workId === work.id), '画像参照先が見つかりません。');
  const numbers = new Set();
  for (const design of work.designs) {
    requireValue(record(design) && validId(design.id) && !ids.has(design.id)
      && typeof design.number === 'string' && /^[0-9]{3}$/.test(design.number)
      && design.number !== '000' && !numbers.has(design.number), '個別設計のUUIDまたは表示番号が不正です。');
    requireValue(strings(design, [...designFields, 'imageReview']) && typeof design.complete === 'boolean'
      && typeof design.noText === 'boolean' && ['one', 'two', 'none'].includes(design.textLayout)
      && Array.isArray(design.textLines) && design.textLines.every(line => typeof line === 'string')
      && record(design.priorityDetail) && Array.isArray(design.history), '個別設計の欄または履歴が不正です。');
    requireValue(design.textMode === undefined || (typeof design.textMode === 'string' && enumValue(textModes, design.textMode)),
      '個別設計の文字の扱いが不正です。');
    requireValue(design.imageId === null || (byId.get(design.imageId)?.workId === work.id
      && byId.get(design.imageId).role === 'original'), '個別設計の画像参照が不正です。');
    validateTextParts(design.imageProduction?.settings?.textParts);
    const compositionScale = design.imageProduction?.settings?.compositionScale;
    requireValue(compositionScale === undefined || validCompositionScale(compositionScale), '画像全体の縮小率が不正です。');
    numbers.add(design.number);
    ids.add(design.id);
  }
  for (const key of ['tab', 'main']) {
    const choice = work.submission?.[key];
    if (choice == null) continue;
    requireValue(record(choice) && (choice.imageId ? byId.get(choice.imageId)?.workId === work.id : numbers.has(choice.number)),
      '提出用の画像選択が、作品内の番号または原画を参照していません。');
  }
  return data;
}

export async function exportBackup(JSZip, series, work, images, fonts = []) {
  const zip = new JSZip();
  const imageIds = [...series.imageIds, ...work.imageIds];
  const data = { format: 'line-emoji-studio-backup', schemaVersion, series, work, images: [] };
  for (const id of imageIds) {
    const image = images.find(item => item.id === id);
    requireValue(image?.original instanceof Blob && image.original.size, 'バックアップ対象の原画または参照画像が見つかりません。');
    const { original, submissionPng, ...metadata } = image;
    const originalFile = originalPath(id);
    const pngFile = submissionPng ? pngPath(id) : null;
    data.images.push({ ...metadata, originalFile, originalType: original.type, pngFile });
    zip.file(originalFile, await original.arrayBuffer());
    if (pngFile) zip.file(pngFile, await submissionPng.arrayBuffer());
  }
  if (fonts.length) {
    data.series = { ...series, customFonts: [] };
    for (const { fontId: id, name, format, blob } of fonts) {
      const file = fontPath({ id, format });
      data.series.customFonts.push({ id, name, format, file });
      zip.file(file, await blob.arrayBuffer());
    }
  }
  validateManifest(data);
  zip.file('design.json', JSON.stringify(data, null, 2));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

export async function inspectBackup(JSZip, file) {
  let zip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer(), { checkCRC32: true });
  } catch {
    throw new Error('ZIPを読み込めません。ファイルの破損または形式を確認してください。');
  }
  const manifest = zip.file('design.json');
  requireValue(manifest, 'ZIP内に design.json がありません。');
  let data;
  try {
    data = JSON.parse(await manifest.async('string'));
  } catch {
    throw new Error('design.json をJSONとして読み込めません。');
  }
  validateManifest(data);
  const allowed = new Set(['design.json']);
  const images = [];
  for (const { originalFile, originalType, pngFile, ...image } of data.images) {
    const original = await readBlob(originalFile, originalType);
    const submissionPng = pngFile ? await readBlob(pngFile, 'image/png') : null;
    images.push({ ...image, original, submissionPng });
  }
  const { customFonts = [], ...series } = data.series;
  const fonts = [];
  for (const { id, name, format, file } of customFonts) {
    const blob = await readBlob(file, '', '追加フォント');
    await checkFontBytes(blob, format);
    fonts.push({ fontId: id, name, format, blob });
  }
  for (const entry of Object.values(zip.files)) {
    requireValue(entry.dir || (allowed.has(entry.name) && entry.unsafeOriginalName === entry.name),
      'ZIP内に定義されていないファイルがあります。');
  }
  return { series, work: data.work, images, ...(fonts.length ? { fonts } : {}) };

  async function readBlob(path, type, label = '画像') {
    const file = zip.file(path);
    requireValue(file, 'ZIP内の' + label + 'ファイルが不足しています。');
    allowed.add(path);
    const bytes = await file.async('uint8array');
    requireValue(bytes.length, 'ZIP内に空の' + label + 'があります。');
    return new Blob([bytes], { type });
  }
}

export function duplicateBackup(source) {
  const { series, work, images, fonts = [] } = structuredClone(source);
  const idMap = new Map([series, work, ...work.designs, ...images].map(item => [item.id, uuid()]));
  const mapId = id => id === null ? null : idMap.get(id);
  for (const key of ['tab', 'main']) {
    if (work.submission?.[key]?.imageId) work.submission[key].imageId = mapId(work.submission[key].imageId);
  }
  if (work.publication?.registration) work.publication.registration.workSetId = mapId(work.id);
  const timestamp = now();
  return {
    series: [{ ...series, id: mapId(series.id), imageIds: series.imageIds.map(mapId), createdAt: timestamp, updatedAt: timestamp }],
    works: [{ ...work, id: mapId(work.id), seriesId: mapId(series.id), imageIds: work.imageIds.map(mapId),
      createdAt: timestamp, updatedAt: timestamp, backupAt: null,
      designs: work.designs.map(design => ({ ...design, id: mapId(design.id), imageId: mapId(design.imageId) })) }],
    ...(fonts.length ? { fonts: fonts.map(font => ({ ...font, id: mapId(series.id) + ':' + font.fontId, seriesId: mapId(series.id) })) } : {}),
    images: images.map(image => ({ ...image, id: mapId(image.id), seriesId: mapId(series.id), workId: mapId(image.workId) }))
  };
}
