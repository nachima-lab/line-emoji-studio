import { kinds, seriesFields, protagonists, referenceModes, referenceRoles, designFields } from './model.mjs';
import { designLabels, designDocument } from './design.mjs';
import { button, card, el, heading, labeled, copyText } from './ui.mjs';

export const consultationRules = 'まず決めるために必要なことを最大5つ質問してください。推測で埋めず、いきなり最終JSONや最終文案を出さないでください。複数案は2〜3個の選択肢・理由・注意点を示し、私が選んだ内容を確認してから最終出力してください。';
export function contextText(series, work, { includeDesign = true } = {}) {
  return [kinds[series.type], 'シリーズ — ' + series.settings.name,
    work ? '作品セット — ' + work.name + '／' + work.count + '個' : '作品セットは相談して決めます。',
    ...Object.entries(seriesFields).map(([key, label]) => label + ' — ' + (series.settings[key]?.trim() || '未入力')),
    '中心に描くもの — ' + (protagonists[work?.protagonist === 'inherit' ? series.protagonist : work?.protagonist ?? series.protagonist] || '未定'),
    ...(work ? ['使うお手本画像 — ' + (referenceModes[work.referenceMode] ?? '未入力')] : []),
    'お手本画像でそろえるもの — ' + (referenceRoles[work?.referenceRole ?? series.referenceRole] ?? '未入力'),
    'キャラクター基本設計 — ' + (series.characterDesign?.text || '未定'),
    ...(work && includeDesign ? ['現在の設計', JSON.stringify(designDocument(series, work), null, 2)] : [])].join('\n');
}

export function consultationPrompt(kind, series, work) {
  const task = kind === 'reference'
    ? 'お手本画像を相談します。基本形、表情とポーズ、モチーフ、固定色、線と塗り、文字、避けたい表現から必要なことを決めます。最後に画像生成用の文章と、制作室に残す文章（キャラクター基本設計・シリーズの決めごと・お手本画像の使い方）を別々に出してください。'
    : work ? '各番号の設計を相談します。最後に提示した形式と同じ series・set・emojis の設計JSONを、すべての番号と項目を含めて出してください。空欄は「該当なし」としてください。'
      : 'シリーズの決めごとを相談します。最後に、シリーズ名を含む決めごとを上記の欄名ごとに「欄名：内容」の形式で出してください。';
  return [consultationRules, contextText(series, work), task].join('\n\n');
}

export function referenceSheetPrompt(series, work) {
  return ['このシリーズで使うお手本画像（参照シート）を1枚、画像として生成してください。',
    contextText(series, work, { includeDesign: false }),
    '画風（線・塗り）、配色、文字の見本、モチーフの見本を、見比べやすく並べた見本集にしてください。キャラクターの特徴をそろえる設定なら、顔・体形・特徴も見本に含めてください。各番号の完成した絵文字・スタンプの構図そのものは描かないでください。未入力の項目が制作に必要なら、画像を生成する前に確認してください。',
    'この相談文を制作室からChatGPTに貼っています。生成した画像は端末に保存し、制作室の「' + (work ? 'セット専用' : 'シリーズ共通') + 'のお手本画像」に登録します。'].join('\n\n');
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

export function newSeriesPrompt(type) {
  return [consultationRules, '新しい' + kinds[type] + 'の企画を相談します。次の段階を順番に進め、各段階で私の確認を取ってから次へ進んでください。',
    '①企画の方向：スタンプか絵文字か、テーマ・世界観、使う場面と相手、画風、個数（絵文字24／32／40、スタンプ8／16／24／32／40）、シリーズ名の候補。',
    '②シリーズの決めごと：画風の詳細、線・塗り、色、文字の扱い、NGなど。作品セットで中心に描くもの（文字が主役 text／キャラクターが主役 character／モチーフが主役 motif／シリーズに従う inherit）、使うお手本画像（使わない none／シリーズ共通 series／セット専用 work）、お手本画像でそろえるもの（画風 style／キャラクターの特徴 character）を、質問と選択肢で一緒に決めてください。お手本画像は制作室で登録するので、この相談では使い方を決めます。',
    '③各番号の個別設計：文言、使用場面、描くもの・構図。',
    '全部決まったら「ではJSONで出しますか」と提案し、私が了承してから、制作室の「ChatGPTの答えを取り込む」に貼れるJSON本体を出してください。',
    'series は全13項目、set は作品セット名 name・整数 count と、相談で決めた protagonist・referenceMode・referenceRole（日本語のラベルではなく上記の英字の値）を含めます。シリーズ共通の設定も決めたときは series に protagonist と referenceRole を追加できます。emojis は全番号分の配列です。番号は001から3桁文字列、空欄は「該当なし」。以下は構造例です。実際には全番号を出してください。',
    JSON.stringify({ series: Object.fromEntries(Object.entries(seriesFields).map(([key,label]) => [key,label])),
      set: { name: '作品セット名', count: type === 'emoji' ? 24 : 8, protagonist: 'character', referenceMode: 'work', referenceRole: 'character' },
      emojis: [{ number: '001', ...Object.fromEntries(designFields.map(key => [key,designLabels[key]])) }] }, null, 2)].join('\n\n');
}

export function revisionPrompt(series, work, item, result) {
  return ['番号 ' + item.number + ' の個別設計を見直します。基本1案を提案し、私が納得するまで相談してください。',
    '案が明示的に確定したら、追加の依頼を待たず、下と同じ形式の更新JSONを出してください。series と set は保持し、emojis はこの番号だけにしてください。空欄は「該当なし」。画像調整画面の「この番号の更新JSONを取り込む」に貼るよう案内してください。',
    '問題点 — ' + ([item.imageProduction?.fixMemo, ...(result?.warnings ?? []), result?.error].filter(Boolean).join('、') || '相談で確認'),
    ...(result?.duplicates?.length ? ['出力が重複する番号 — ' + result.duplicates.join('、')] : []),
    '共通画風と現在の個別設計', JSON.stringify(designDocument(series, work, new Set([item.number])), null, 2)].join('\n\n');
}
