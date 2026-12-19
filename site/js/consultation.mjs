import { recommendationPrompt } from './recommendations.mjs';
import { kinds, seriesFields, protagonists, referenceModes, referenceRoles, effectiveReference, designFields } from './model.mjs';
import { designLabels, designDocument } from './design.mjs';
import { button, card, el, heading, labeled, copyText } from './ui.mjs';

const backgroundColorPrompt = [
  '画風に合わせて透過方式を自動で決め、設計JSONの set.transparencyMode に書いてください。技術的な選択や採用する方式をユーザーに確認しないでください。',
  '濃い輪郭で閉じていて白ふちがない絵は edge-white を選び、背景を均一な白にします。白ふちを残す絵は color-key を選び、絵に使わない白以外の背景色を set.backgroundColor に name（色名）と hex（#RRGGBB）の組で書きます。文字の内側の白まで抜きたい絵は legacy を選びます。'
].join('\n');

export const consultationRules = '確認は大きな分岐だけに絞り、Yes/Noまたは2択で尋ねてください。回答済みのことは聞き直さず、こだわりのない項目は第一候補で進めてください。';
const styleDecision = '最初に「画風は決まっていますか？」をYes/Noで確認してください。指定済みなら聞き直さず、その画風で進めます。未定なら、いきなり参照シートを作らず、同じ文言で画風の違う見本画像を2枚生成し、文言が未定なら「ありがとう」などを仮に使い、実物を見て選べるようにしてください。選んだ見本の画風でモチーフ違いを数点生成して並べ、参照画像にしてください。';
const castDecision = '画風と同じく、登場人物の構成は作品全体を左右する分岐です。未回答なら、女性のみ・男性のみ・男女混合・動物や物が主役などから企画に合う第一候補を、年齢感（成人・子どもなど）も含めて「登場人物は成人の男女を混ぜる案でいい？」のように一度だけ軽く確認してください。Yes/Noか2択でまとめ、年齢感を別に聞き直さないでください。回答済みならその内容を使い、こだわりがなければ第一候補で進めてください。合意した内容は series.rules の「登場人物の構成」とキャラクター造形に記録し、想定購入者は series.audience に記録してください。同じ1人で統一するか複数が登場するかも同じ提案に含め、決まった人数は series.rules の「登場キャラ数」に記録してください。複数で人数が未定なら「登場キャラ数：複数」と記録します。';
const productionDecisions = '文字を入れるかなどの大きな分岐も、未回答のものだけYes/Noまたは2択で確認してください。';
const textModeDecision = '文字を入れるかを確認し、入れる場合は「生成AIに文字まで入れてもらう」「アプリで自分で入れる」の2択で決めます。各番号に textMode を指定してください。ai は生成AIに文字まで、none は文字なしで表情や構図で表現、manual は文字なしで画像を生成し後からアプリで入れます。文言（phrase）に目印や記号を追加しないでください。';
const standaloneNames = '作品には内容が分かる作業名（例「昭和レトロ乙女・日常返事」）を自動で付けて、set.name に書いてください。「この作業名で進めます。分かりづらければ変えられます」と一度伝え、返答を待たずに進めます。シリーズ名は聞かず、series.name を省略してください。正式タイトルは提出準備で決めます。';
const workingNames = 'シリーズ名と作品名には内容が分かる作業名（例「昭和レトロ乙女・日常返事」）を自動で付けてください。「この作業名で進めます。分かりづらければ変えられます」と一度伝え、返答を待たずに進めます。正式タイトルは提出準備で決めます。';
const batchDesign = '個別設計はまとめて進め、一覧を見せて最終確認を求めないでください。修正は画像を見てから行います。';

export function contextText(series, work, { includeDesign = true } = {}) {
  const effective = effectiveReference(series, work);
  return [kinds[series.type], ...(series.settings.name ? ['シリーズ — ' + series.settings.name] : []),
    work ? '作品セット — ' + work.name + '／' + work.count + '個' : '作品セットは相談して決めます。',
    ...Object.entries(seriesFields).filter(([key]) => key !== 'name' || series.settings.name).map(([key, label]) => label + ' — ' + (series.settings[key]?.trim() || '未入力')),
    '中心に描くもの — ' + (protagonists[effective.protagonist.value] ?? '各番号の設計に従う'),
    ...(work ? ['使用する参照画像 — ' + (referenceModes[effective.referenceMode] ?? '未入力')] : []),
    '参照画像でそろえるもの — ' + (work ? referenceRoles[effective.referenceRole.value] : (referenceRoles[series.referenceRole] ?? '未入力（設定を継承するセットでは画風をそろえる）')),
    'キャラクター基本設計 — ' + (series.characterDesign?.text || '未定'),
    ...(work && includeDesign ? ['現在の設計', JSON.stringify(designDocument(series, work), null, 2)] : [])].join('\n');
}

export function consultationPrompt(kind, series, work) {
  if (kind === 'reference') return referenceSheetPrompt(series, work);
  const task = work ? '各番号の設計を相談します。最後に、提示した形式の series・set・emojis を含む設計JSONを、全番号分出してください。共通の protagonist・referenceRole は series に、referenceMode は set に書きます。セット固有の設定は合意した変更か保存済みの設定だけを set に書き、継承中の項目は省略できます。文章の空欄は「該当なし」としてください。'
      : 'シリーズの決めごとを相談します。最後に、シリーズ名を含む決めごとを上記の欄名ごとに「欄名：内容」の形式で出してください。';
  return [consultationRules, styleDecision, productionDecisions,
    ...(work ? [recommendationPrompt, backgroundColorPrompt, castDecision, textModeDecision, series.settings.name
      ? '既存のシリーズ名と作品名は作業名として引き継ぎます。'
      : '既存の作業名を引き継ぎ、series.name は省略してください。',
    '選んだ見本は端末に保存し、この作品の参照画像に登録します。正式タイトルは提出準備で決めます。'] : [workingNames]), batchDesign, contextText(series, work), task].join('\n\n');
}

export function referenceRegistrationInstruction(series, work) {
  const mode = work ? effectiveReference(series, work).referenceMode : 'series';
  if (!series.settings.name && mode !== 'none') {
    return '生成した画像は端末に保存し、制作室の「この作品の参照画像」に登録します。';
  }
  return {
    series: '生成した画像は端末に保存し、制作室のシリーズ共通参照画像に登録します。',
    work: '生成した画像は端末に保存し、制作室のセット専用参照画像に登録します。',
    both: '生成した画像は端末に保存し、共有する見本はシリーズ共通参照画像に、この作品だけの見本はセット専用参照画像に登録します。',
    none: '現在は参照画像を使用しない設定です。生成した画像は端末に保存し、使用設定を変更したときに、選んだ登録欄に登録します。'
  }[mode];
}

const filled = value => {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\{｛](?:質感|色調|参照先|線|禁止事項|キャラクター造形)[\}｝]/g, '').trim();
  return /^(?:該当なし|未設定|未入力|未定|なし|特になし)[。.]?$/.test(text) ? '' : text;
};
const distinct = values => [...new Set(values.map(filled).filter(Boolean))];

function memoValue(lines, label) {
  for (const line of lines) {
    const match = line.match(/^\s*(?:[-・]\s*)?([^:：]+)[:：]\s*(.+)$/);
    if (match && label.test(match[1].trim()) && filled(match[2])) return filled(match[2]);
  }
  return '';
}

function singleCharacter(lines) {
  const counts = lines.flatMap(line => {
    const count = line.match(/^\s*(?:[-・]\s*)?(?:登場キャラ(?:クター)?(?:の人数|数)?|キャラ(?:クター)?数)\s*[:：]\s*(\d+)\s*(?:人|体|匹|名)?\s*$/);
    if (count) return [+count[1]];
    if (/複数(?:の)?キャラ|(?:登場キャラ(?:クター)?(?:数|の人数)?|キャラ(?:クター)?数)\s*[:：]\s*複数|(?:登場|キャラ).*(?:2|２|二|ふたり)(?:人|体|匹)/.test(line)) return [2];
    return /^(?:[-・]\s*)?単一キャラ(?:クター)?(?:作品)?[。]?$|(?:キャラクター|キャラ)(?:だけ|のみ)が登場|登場(?:キャラ(?:クター)?|人物)は(?:1|１|一)人(?:だけ|のみ)?[。]?$/.test(line.trim()) ? [1] : [];
  });
  return counts.length > 0 && counts.every(count => count === 1);
}

export function referenceSheetPrompt(series, work) {
  const settings = series.settings;
  const workCharacter = filled(work?.characterDesign?.text);
  const seriesCharacter = filled(series.characterDesign?.text);
  const memo = distinct([workCharacter, seriesCharacter, settings.rules, settings.style, settings.composition])
    .flatMap(text => text.normalize('NFKC').split(/\r?\n/));
  const style = memoValue(memo, /^(?:画風|絵柄)$/) || settings.style;
  const world = memoValue(memo, /^(?:世界観|雰囲気|テーマ)$/);
  const notes = distinct([memoValue(memo, /^(?:補足|制作メモ)$/),
    ...filled(settings.rules).split(/\r?\n/).filter(line => !/[:：]/.test(line))]);
  const value = (label, alternatives = []) => memoValue(memo, label) || distinct(alternatives).join('／') || '未設定。生成前に相談して決める';
  const protagonist = effectiveReference(series, work).protagonist.value;
  const motifs = distinct((work?.designs ?? []).map(item => item.motif));
  const prohibited = distinct([memoValue(memo, /^(?:禁止事項|禁止表現|NG(?:表現)?)$/), settings.ng, ...(work?.designs ?? []).map(item => item.ng)]);
  const character = value(/^(?:キャラクター造形|キャラクター|造形)$/, [workCharacter || seriesCharacter]);
  return ['参照画像を作ってください。目的は画風（質感・雰囲気・色感）を伝えることだけです。\nキャラクターの造形を固定するためのシートではありません。',
    styleDecision,
    '【画風】',
    '- 質感：' + value(/^質感$/, [settings.fill, style]),
    '- 色調：' + value(/^(?:色調|配色|固定色|基準色)$/, [settings.color]),
    '- 雰囲気の参照先：' + value(/^(?:雰囲気の参照先|参照先|参考)$/, [world]),
    '- 線：' + value(/^(?:線|線の特徴)$/, [settings.line]),
    ...(notes.length ? ['- 制作の補足：' + notes.join('／')] : []),
    '- 未設定の項目のうち画風の方向を左右する点だけ確かめ、こだわりがなければ第一候補で進める',
    '【禁止事項】',
    '- ' + (prohibited.join('／') || '作品固有の禁止事項は未設定。生成前に相談して決める'),
    '- タイトル文字、装飾枠、説明文を入れない',
    '- 特定のキャラクターを主役として大きく描かない',
    '【配置】',
    '- 白または生成りの背景に、画風が分かるモチーフを6〜8点、小さく並べる',
    '- モチーフは作品の題材から選ぶ。作品：' + (filled(work?.name ?? settings.name) || '相談して決める') + (motifs.length ? '。題材：' + motifs.join('、') : ''),
    '- 各モチーフは独立して描き、重ねない',
    '【採用基準・生成前に確定】',
    '- 画風（質感・色調・線）が指定どおりである',
    '- 禁止事項に触れていない',
    '- 上記を満たしたら採用します。生成後に基準を追加して「採用しない」とは言わないでください',
    '- 不合格の場合は、どの基準に触れたかを1点だけ挙げ、その部分だけ直してください',
    '- 全体の作り直しは禁止。再生成は最大2回まで',
    ...(protagonist === 'character' && singleCharacter(memo) ? [
      '', '※この作品はこのキャラクターだけが登場します',
      '- キャラクター：' + character,
      '- シートには正面・横向き・表情4種を、白背景に小さく並べる',
      '- 三面図やポーズ集は作らない',
      '- 画風は上記の指定どおり。キャラクターを現代のマスコット風に寄せない'
    ] : []),
    '', referenceRegistrationInstruction(series, work)].join('\n');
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
  return [consultationRules, '新しい' + kinds[type] + 'の企画を相談します。', styleDecision, castDecision, productionDecisions, textModeDecision, standaloneNames,
    '①企画の方向：スタンプか絵文字か、テーマ・世界観、使う場面と相手、画風、個数（絵文字24／32／40、スタンプ8／16／24／32／40）。',
    '②作品の決めごと：画風、線・塗り、色、文字の扱い、NGなど。作品で中心に描くもの（文字が主役 text／キャラクターが主役 character／モチーフが主役 motif）と、参照画像でそろえるもの（画風 style／キャラクターの特徴 character）を決めます。使用する参照画像（使わない none／この作品で使う work）は、希望があれば反映し、こだわりがなければ第一候補で進めます。選んだ見本は端末に保存し、制作室の「この作品の参照画像」に登録するよう案内してください。',
    '参照画像に使う質感・色調・雰囲気の参照先・禁止事項と、登場キャラクターの人数・造形は、決まっている範囲で記録します。決まった内容は series.rules に「質感：…」「色調：…」「雰囲気の参照先：…」「禁止事項：…」「登場キャラ数：1」「キャラクター造形：…」のように項目ごとに改行して記録してください。人数は作品で実際に登場する全員を数え、未確定のものは推測しないでください。線は series.line に書いてください。',
    '③各番号の個別設計：文言、使用場面、描くもの・構図。',
    batchDesign, recommendationPrompt, backgroundColorPrompt,
    '大きな分岐が決まったら、制作室の「ChatGPTの答えを取り込む」に貼れるJSON本体をまとめて出してください。出力前の追加確認は不要です。',
    'series にシリーズ名を除いた共通の12項目と、合意した protagonist・referenceRole を書いてください。set に作品セット名 name、整数 count、referenceMode を書きます。set の protagonist・referenceRole は通常省略してシリーズの設定を使います。セット固有の変更が必要な場合だけ英字の具体値を書いてください。既存の個別設定からシリーズ共通に戻す場合は inherit を指定します。emojis は全番号分の配列です。番号は001から3桁文字列、文章の空欄は「該当なし」。以下は構造例です。',
    JSON.stringify({ series: { ...Object.fromEntries(Object.entries(seriesFields).filter(([key]) => key !== 'name').map(([key,label]) => [key,label])),
      protagonist: 'character', referenceRole: 'character' },
      set: { name: '作品セット名', count: type === 'emoji' ? 24 : 8, referenceMode: 'work' },
      emojis: [{ number: '001', textMode: 'manual', ...Object.fromEntries(designFields.map(key => [key,designLabels[key]])) }] }, null, 2)].join('\n\n');
}

export function restylePrompt(work) {
  const rows = work.designs.flatMap(item => {
    const fields = [item.phrase, item.usageScene, item.composition].map(value => value ?? '');
    if (!fields.some(filled)) return [];
    return [JSON.stringify({ 番号: item.number, 文言: fields[0], 使用場面: fields[1], 構図: fields[2] })];
  });
  return ['今の作品の文言・使用場面・構図を引き継ぎ、別の画風の新しい作品を作ります。記入済みの文言は原文どおり使い、一覧を貼り直すよう求めないでください。空欄や未着手の番号は、企画に沿って第一候補で補ってください。',
    '既存作品を上書きせず、新規作品として取り込める設計JSONを出してください。既存の画像と旧画風の参照画像は引き継ぎません。出力したJSONは制作室の「新しく作る」にある「ChatGPTの答えを取り込む」から取り込むよう案内してください。',
    '元の作品：' + work.name, '作品の個数：' + work.count + '個。構造例の個数ではなく、この個数を使ってください。',
    '記入済みの個別設計（1行1件）', rows.length ? rows.join('\n') : 'まだ記入済みの個別設計はありません。文言の方向だけ確認して進めてください。',
    newSeriesPrompt(work.type)].join('\n\n');
}

export function revisionPrompt(series, work, item, result) {
  return ['番号 ' + item.number + ' の個別設計を見直します。基本1案を提案し、私が納得するまで相談してください。',
    '案が明示的に確定したら、追加の依頼を待たず、下と同じ形式の更新JSONを出してください。series と set は保持し、emojis はこの番号だけにしてください。空欄は「該当なし」。既存の textMode は文字の扱いを変更するときだけ更新してください。画像調整画面の「この番号の更新JSONを取り込む」に貼るよう案内してください。',
    '問題点 — ' + ([item.imageProduction?.fixMemo, ...(result?.warnings ?? []), result?.error].filter(Boolean).join('、') || '相談で確認'),
    ...(result?.duplicates?.length ? ['出力が重複する番号 — ' + result.duplicates.join('、')] : []),
    '共通画風と現在の個別設計', JSON.stringify(designDocument(series, work, new Set([item.number])), null, 2)].join('\n\n');
}
