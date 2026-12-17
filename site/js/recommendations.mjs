import { fonts } from './text-fonts.mjs';

export const recommendationPrompt = [
  '作品の画風と読みやすさに合わせ、設計JSONの set.textRecommendations に文字入れのおすすめを含めてください。',
  'font は次の同梱19種から正式名で1つ選び、文字色 textColors と縁色 outlineColors は色名とカラーコード #RRGGBB の組で各3色程度提案してください。',
  fonts.map(font => font.name).join('、'),
  'font は文字列、textColors と outlineColors はそれぞれ name（色名、例：墨色）と hex（例：#333333）を持つオブジェクトの配列です。'
].join('\n');

function colors(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => typeof row?.name === 'string' && row.name.trim()
    && typeof row.hex === 'string' && /^#[0-9a-f]{6}$/i.test(row.hex))
    .map(row => ({ name: row.name.trim(), hex: row.hex.toUpperCase() }));
}

export function recommendations(value) {
  const font = fonts.find(row => row.name === value?.font)?.name;
  const textColors = colors(value?.textColors);
  const outlineColors = colors(value?.outlineColors);
  if (font || textColors.length || outlineColors.length) {
    return { ...(font ? { font } : {}), textColors, outlineColors };
  }
}
