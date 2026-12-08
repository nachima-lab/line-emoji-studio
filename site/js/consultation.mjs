import { kinds, seriesFields, protagonists } from './model.mjs';
import { designDocument } from './design.mjs';
import { button, card, el, heading, labeled, copyText } from './ui.mjs';

export const consultationRules = 'まず決めるために必要なことを最大5つ質問してください。推測で埋めず、いきなり最終JSONや最終文案を出さないでください。複数案は2〜3個の選択肢・理由・注意点を示し、私が選んだ内容を確認してから最終出力してください。';
export function contextText(series, work) {
  return [kinds[series.type], 'シリーズ — ' + series.settings.name,
    work ? '作品セット — ' + work.name + '／' + work.count + '個' : '作品セットは相談して決めます。',
    ...Object.entries(seriesFields).map(([key, label]) => label + ' — ' + (series.settings[key] || '未定')),
    '中心に描くもの — ' + (protagonists[work?.protagonist === 'inherit' ? series.protagonist : work?.protagonist ?? series.protagonist] || '未定'),
    'お手本画像でそろえるもの — ' + ((work?.referenceRole ?? series.referenceRole) === 'character' ? 'キャラクターの見た目' : '画風'),
    'キャラクター基本設計 — ' + (series.characterDesign?.text || '未定'),
    ...(work ? ['現在の設計', JSON.stringify(designDocument(series, work), null, 2)] : [])].join('\n');
}

export function consultationPrompt(kind, series, work) {
  const task = kind === 'reference'
    ? 'お手本画像を相談します。基本形、表情とポーズ、モチーフ、固定色、線と塗り、文字、避けたい表現から必要なことを決めます。最後に画像生成用の文章と、制作室に残す文章（キャラクター基本設計・シリーズの決めごと・お手本画像の使い方）を別々に出してください。'
    : work ? '各番号の設計を相談します。最後に提示した形式と同じ series・set・emojis の設計JSONを、すべての番号と項目を含めて出してください。空欄は「該当なし」としてください。'
      : 'シリーズの決めごとを相談します。最後に、シリーズ名を含む決めごとを上記の欄名ごとに「欄名：内容」の形式で出してください。';
  return [consultationRules, contextText(series, work), task].join('\n\n');
}

export function consultationBox(label, value) {
  const text = el('textarea', { rows: '8', readonly: '' });
  text.value = value;
  const result = el('p', { role: 'status' });
  return card(heading(label), labeled('相談文の全文', text),
    button('相談文をコピーする', async () => {
      if (!await copyText(text.value, result)) { text.focus(); text.select(); }
    }), result);
}
