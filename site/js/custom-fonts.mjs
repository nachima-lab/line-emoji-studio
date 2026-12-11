import { requireValue, uuid } from './model.mjs';

export const formats = { woff2: 'wOF2', woff: 'wOFF', ttf: '\u0000\u0001\u0000\u0000', otf: 'OTTO' };
export const customFontId = value => typeof value === 'string' && /^custom-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
export const fontPath = font => 'fonts/' + font.id + '.' + font.format;

export async function checkFontBytes(blob, format) {
  const signature = String.fromCharCode(...new Uint8Array(await blob.slice(0, 4).arrayBuffer()));
  requireValue(Object.hasOwn(formats, format) && (signature === formats[format] || format === 'ttf' && signature === 'true'),
    'ファイルの中身が指定のフォント形式と一致しません。');
}
export async function readCustomFont(file, name) {
  const format = file?.name.split('.').at(-1).toLowerCase();
  requireValue(file && Object.hasOwn(formats, format), 'WOFF2・WOFF・TTF・OTFのフォントファイルを選んでください。');
  name = name.trim();
  requireValue(name && name.length <= 60, 'フォントの表示名を1〜60文字で入力してください。');
  await checkFontBytes(file, format);
  const id = 'custom-' + uuid();
  try { await new FontFace('Studio-test-' + id, await file.arrayBuffer()).load(); }
  catch { throw new Error('フォントを読み込めません。対応形式の正常なファイルを選んでください。'); }
  return { id, name, format, blob: file.slice() };
}

export const catalog = records => records.map(({ fontId, name }) => ({ id: fontId, name, weights: [400] }));
export const effectiveFont = (part, records = []) => {
  if (!customFontId(part.fontId)) return part;
  const font = records.find(row => row.fontId === part.fontId);
  return { ...part, fontId: font ? font.fontId + '-' + font.seriesId : 'noto', weight: font ? 400 : 700 };
};
