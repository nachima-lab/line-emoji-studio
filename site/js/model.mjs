export const schemaVersion = 1;
export const specs = {
  emoji: { counts: [24, 32, 40], width: 180, height: 180, zipMB: 20, margin: 'minimal' },
  sticker: { counts: [8, 16, 24, 32, 40], maxWidth: 370, maxHeight: 320, evenDimensions: true, zipMB: 60, marginPx: 10, main: [240, 240] }
};
export const commonSpec = { format: 'PNG', transparent: true, color: 'RGB', minDpi: 72, imageMB: 1, tab: [96, 74], title: 40, description: 160 };
export const kinds = { emoji: '絵文字', sticker: 'スタンプ' };
export const seriesFields = {
  name: 'シリーズ名', audience: '想定購入者', usageScene: '使用場面', style: '絵柄', line: '線',
  fill: '塗り', color: '色', text: '文字', whiteOutline: '白フチ', background: '背景',
  composition: '基本構図', ng: 'NG表現', rules: 'その他の共通ルール'
};
export const designFields = ['phrase', 'motif', 'usageScene', 'composition', 'poseMovement',
  'expression', 'direction', 'mainColor', 'subColor', 'decoration', 'text', 'textPosition',
  'textSizePolicy', 'required', 'ng', 'priority'];
export const textModes = { ai: '生成AIに文字まで', none: '文字なし', manual: '自分で文字入れ' };
export const letteringMark = item => item.textMode === 'manual' ? ' ★' : '';
export const formalTitle = work => work.publication?.titles?.ja?.trim() || work.sales?.title?.trim() || '';
export const workTitle = work => formalTitle(work) || work.name;
export const statuses = { production: '制作中', preparing: '提出準備完了', scheduled: '申請予定', submitted: '申請済み', reviewing: '審査中', approved: '承認', selling: '販売中' };
export const protagonists = { inherit: 'シリーズ共通の設定を使う', text: '文字主体', character: 'キャラクター主体', motif: 'モチーフ主体' };
export const referenceModes = { series: 'シリーズ共通のみ', work: '作品セット専用のみ', both: '両方', none: '使用しない' };
export const referenceRoles = { style: '画風をそろえる', character: 'キャラクターの見た目をそろえる' };
export const workReferenceRoles = { inherit: 'シリーズ共通の設定を使う', ...referenceRoles };
export function effectiveReference(series, work) {
  function resolve(key, fallback) {
    // Legacy sets with no stored role used style; new sets explicitly store inherit.
    if (work && key === 'referenceRole' && work[key] == null) return { value: 'style', source: '初期値' };
    const individual = work?.[key] ?? 'inherit';
    if (individual !== 'inherit') return { value: individual, source: 'セットに保存済み' };
    const shared = series[key];
    return shared && shared !== 'inherit' ? { value: shared, source: 'シリーズ共通' } : { value: fallback, source: '初期値' };
  }
  return { protagonist: resolve('protagonist', null), referenceRole: resolve('referenceRole', 'style'),
    referenceMode: work?.referenceMode ?? 'none' };
}
export const uuid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}
function metadata(type) {
  requireValue(Object.hasOwn(specs, type), '制作種別が無効です。');
  return { id: uuid(), schemaVersion, type, createdAt: now(), updatedAt: now() };
}
export function createSeries(type, values, { standalone = false } = {}) {
  const settings = Object.fromEntries(Object.keys(seriesFields).map(key => [key, values[key] ?? (key === 'background' ? '透明' : '')]));
  validateSettings(settings, { allowUnnamed: standalone });
  return { ...metadata(type), settings, characterDesign: {}, imageIds: [] };
}
export function validateSettings(settings, { allowUnnamed = false } = {}) {
  requireValue(settings && Object.keys(seriesFields).every(key => typeof settings[key] === 'string'), 'シリーズ共通設定の文字列が不足しています。');
  requireValue(allowUnnamed || settings.name.trim(), 'シリーズ名を入力してください。');
}
export function createWork(series, { name, count, protagonist = 'inherit', referenceMode = 'none', referenceRole = 'inherit' }) {
  requireValue(name.trim(), '作品セット名を入力してください。');
  requireValue(specs[series.type].counts.includes(count), '制作種別に対応する個数を選んでください。');
  requireValue(Object.hasOwn(protagonists, protagonist) && Object.hasOwn(referenceModes, referenceMode) && Object.hasOwn(workReferenceRoles, referenceRole), '主役または参照設定が無効です。');
  const designs = Array.from({ length: count }, (_, i) => ({
    id: uuid(), number: String(i + 1).padStart(3, '0'),
    ...Object.fromEntries(designFields.map(key => [key, ''])),
    complete: false, noText: false, textLayout: 'one', textLines: [], priorityDetail: {},
    history: [], imageId: null, imageReview: 'pending'
  }));
  return {
    ...metadata(series.type), seriesId: series.id, name, count, protagonist, referenceMode, referenceRole,
    status: 'production', designs, imageIds: [], history: [], characterDesign: {},
    sales: { plannedDate: '', submittedDate: '', approvedDate: '', saleDate: '', lineItemId: '', title: '', description: '' },
    backupAt: null
  };
}
export function createImage(seriesId, { workId = null, role = 'original', original, metadata = {} }) {
  requireValue(original instanceof Blob && original.size > 0, '画像データがありません。');
  return {
    id: uuid(), schemaVersion, seriesId, workId, role, original, metadata,
    crop: null, scale: 1, offset: { x: 0, y: 0 }, transparency: {},
    submissionPng: null, replacementAdjustment: 'reset', review: 'pending'
  };
}

export const transparencyModes = {
  legacy: '従来の白抜き',
  'edge-white': '端からつながる白だけ抜く',
  'color-key': '指定した背景色を抜く'
};

export const transparencyModeFor = work => work.transparencyMode ?? (work.backgroundColor ? 'color-key' : 'legacy');
