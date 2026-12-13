import { kinds, seriesFields, protagonists, referenceModes, referenceRoles, effectiveReference, designFields } from './model.mjs';
import { designLabels, designDocument } from './design.mjs';
import { button, card, el, heading, labeled, copyText } from './ui.mjs';

export const consultationRules = 'まず決めるために必要なことを最大5つ質問してください。推測で埋めず、いきなり最終JSONや最終文案を出さないでください。複数案は2〜3個の選択肢・理由・注意点を示し、私が選んだ内容を確認してから最終出力してください。';
export function contextText(series, work, { includeDesign = true } = {}) {
  const effective = effectiveReference(series, work);
  return [kinds[series.type], 'シリーズ — ' + series.settings.name,
    work ? '作品セット — ' + work.name + '／' + work.count + '個' : '作品セットは相談して決めます。',
    ...Object.entries(seriesFields).map(([key, label]) => label + ' — ' + (series.settings[key]?.trim() || '未入力')),
    '中心に描くもの — ' + (protagonists[effective.protagonist.value] ?? '各番号の設計に従う'),
    ...(work ? ['使用する参照画像 — ' + (referenceModes[effective.referenceMode] ?? '未入力')] : []),
    '参照画像でそろえるもの — ' + (work ? referenceRoles[effective.referenceRole.value] : (referenceRoles[series.referenceRole] ?? '未入力（設定を継承するセットでは画風をそろえる）')),
    'キャラクター基本設計 — ' + (series.characterDesign?.text || '未定'),
    ...(work && includeDesign ? ['現在の設計', JSON.stringify(designDocument(series, work), null, 2)] : [])].join('\n');
}

export function consultationPrompt(kind, series, work) {
  const task = kind === 'reference'
    ? '参照画像を相談します。基本形、表情とポーズ、モチーフ、固定色、線と塗り、文字、避けたい表現から必要なことを決めます。最後に画像生成用の文章と、制作室に残す文章（キャラクター基本設計・シリーズの決めごと・参照画像の使い方）を別々に出してください。'
    : work ? '各番号の設計を相談します。最後に、提示した形式の series・set・emojis を含む設計JSONを、全番号分出してください。共通の protagonist・referenceRole は series に、referenceMode は set に書きます。セット固有の設定は合意した変更か保存済みの設定だけを set に書き、継承中の項目は省略できます。文章の空欄は「該当なし」としてください。'
      : 'シリーズの決めごとを相談します。最後に、シリーズ名を含む決めごとを上記の欄名ごとに「欄名：内容」の形式で出してください。';
  return [consultationRules, contextText(series, work), task].join('\n\n');
}

export function referenceRegistrationInstruction(series, work) {
  const mode = work ? effectiveReference(series, work).referenceMode : 'series';
  return {
    series: '生成した画像は端末に保存し、制作室のシリーズ共通参照画像に登録します。',
    work: '生成した画像は端末に保存し、制作室のセット専用参照画像に登録します。',
    both: '生成した画像は端末に保存し、共有する見本はシリーズ共通参照画像に、この作品だけの見本はセット専用参照画像に登録します。',
    none: '現在は参照画像を使用しない設定です。生成した画像は端末に保存し、使用設定を変更したときに、選んだ登録欄に登録します。'
  }[mode];
}

export function referenceSheetPrompt(series, work) {
  return ['このシリーズで使う参照画像を1枚、画像として生成してください。',
    contextText(series, work, { includeDesign: false }),
    '画風（線・塗り）、配色、文字の見本、モチーフの見本を、見比べやすく並べた見本集にしてください。キャラクターの特徴をそろえる設定なら、顔・体形・特徴も見本に含めてください。各番号の完成した絵文字・スタンプの構図そのものは描かないでください。未入力の項目が制作に必要なら、画像を生成する前に確認してください。',
    referenceRegistrationInstruction(series, work)].join('\n\n');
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
    '②シリーズの決めごと：画風、線・塗り、色、文字の扱い、NGなど。シリーズで中心に描くもの（文字が主役 text／キャラクターが主役 character／モチーフが主役 motif）と、参照画像でそろえるもの（画風 style／キャラクターの特徴 character）を決めます。セットで使用する参照画像（使わない none／シリーズ共通 series／セット専用 work／両方 both）も確認してください。画像ファイルは制作室で登録します。',
    '③各番号の個別設計：文言、使用場面、描くもの・構図。',
    '全部決まったら「ではJSONで出しますか」と提案し、私が了承してから、制作室の「ChatGPTの答えを取り込む」に貼れるJSON本体を出してください。',
    'series に共通の全13項目と、合意した protagonist・referenceRole を書いてください。set に作品セット名 name、整数 count、referenceMode を書きます。set の protagonist・referenceRole は通常省略してシリーズの設定を使います。セット固有の変更が必要な場合だけ英字の具体値を書いてください。既存の個別設定からシリーズ共通に戻す場合は inherit を指定します。emojis は全番号分の配列です。番号は001から3桁文字列、文章の空欄は「該当なし」。以下は構造例です。',
    JSON.stringify({ series: { ...Object.fromEntries(Object.entries(seriesFields).map(([key,label]) => [key,label])),
      protagonist: 'character', referenceRole: 'character' },
      set: { name: '作品セット名', count: type === 'emoji' ? 24 : 8, referenceMode: 'work' },
      emojis: [{ number: '001', ...Object.fromEntries(designFields.map(key => [key,designLabels[key]])) }] }, null, 2)].join('\n\n');
}

export function revisionPrompt(series, work, item, result) {
  return ['番号 ' + item.number + ' の個別設計を見直します。基本1案を提案し、私が納得するまで相談してください。',
    '案が明示的に確定したら、追加の依頼を待たず、下と同じ形式の更新JSONを出してください。series と set は保持し、emojis はこの番号だけにしてください。空欄は「該当なし」。画像調整画面の「この番号の更新JSONを取り込む」に貼るよう案内してください。',
    '問題点 — ' + ([item.imageProduction?.fixMemo, ...(result?.warnings ?? []), result?.error].filter(Boolean).join('、') || '相談で確認'),
    ...(result?.duplicates?.length ? ['出力が重複する番号 — ' + result.duplicates.join('、')] : []),
    '共通画風と現在の個別設計', JSON.stringify(designDocument(series, work, new Set([item.number])), null, 2)].join('\n\n');
}
