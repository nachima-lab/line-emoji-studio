import { fonts } from './text-fonts.mjs';

export const recommendationPrompt = [
  '作品の画風と読みやすさに合わせ、設計JSONの set.textRecommendations に文字入れのおすすめを含めてください。',
  'font は次の同梱19種から正式名で1つ選び、文字色 textColors と縁色 outlineColors は色名とカラーコード #RRGGBB の組で各3色程度提案してください。',
  '文字入れを想定する場合は direction（vertical＝縦書き、horizontal＝横書き）と side（right＝右、left＝左、top＝上、bottom＝下、center＝中央）を決め、同じ項目に含めてください。',
  '縁なしがふさわしい場合は outlineColors に name が「縁なし」、hex が null の候補を含めてください。',
  fonts.map(font => font.name).join('、'),
  'font は文字列、textColors と outlineColors はそれぞれ name（色名、例：墨色）と hex（例：#333333）を持つオブジェクトの配列です。'
].join('\n');

export const textSides = { right: '右', left: '左', top: '上', bottom: '下', center: '中央' };

function colors(rows, allowNone = false) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => typeof row?.name === 'string' && row.name.trim()
    && ((allowNone && row.hex === null && row.name.trim() === '縁なし')
      || (typeof row.hex === 'string' && /^#[0-9a-f]{6}$/i.test(row.hex))))
    .map(row => ({ name: row.name.trim(), hex: row.hex?.toUpperCase() ?? null }));
}

export function recommendations(value) {
  const font = fonts.find(row => row.name === value?.font)?.name;
  const textColors = colors(value?.textColors);
  const outlineColors = colors(value?.outlineColors, true);
  const direction = ['horizontal', 'vertical'].includes(value?.direction) ? value.direction : null;
  const side = typeof value?.side === 'string' && Object.hasOwn(textSides, value.side) ? value.side : null;
  if (font || textColors.length || outlineColors.length || direction || side) {
    return { ...(font ? { font } : {}), textColors, outlineColors,
      ...(direction ? { direction } : {}), ...(side ? { side } : {}) };
  }
}
