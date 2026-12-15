import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeries, createWork } from '../site/js/model.mjs';
import { consultationPrompt } from '../site/js/consultation.mjs';
import { listingPrompt, readListingJSON, listingPatch, publication, salesText, stampCategories } from '../site/js/submission.mjs';

test('相談の進め方と作品の情報を埋め込み、種別ごとの4言語版を出す', () => {
  for (const type of ['emoji', 'sticker']) {
    const series = createSeries(type, { name: '鳥シリーズ', style: '線画' });
    const work = createWork(series, { name: '試作', count: type === 'emoji' ? 24 : 8 });
    work.designs[0].phrase = 'おはよう';
    for (const text of [consultationPrompt('design', series, work), listingPrompt(series, work)]) {
      for (const term of ['Yes/No', '第一候補', '鳥シリーズ', '試作', 'おはよう']) assert.ok(text.includes(term), term);
    }
    const text = listingPrompt(series, work);
    for (const term of ['日本語・英語・タイ語・繁体字', 'Muse用一括コピー', '実測・照合', '実文字数80以内', '繁体字すべて、半角換算（半角1・全角2）でタイトル40以内、説明文160以内']) assert.ok(text.includes(term), term);
    assert.equal(text.includes('テイスト —'), type === 'sticker');
    if (type === 'sticker') {
      assert.ok(text.includes('テイスト — カワイイ・キュート／ラブリー／カッコいい／ほんわか・癒し／方言・スラング／シュール／面白い・ネタ／挨拶／敬語・丁寧／季節・行事／吹き出し'));
      assert.ok(text.includes('キャラクター — 男性キャラ／女性キャラ／家族・カップル／ネコ／ウサギ／イヌ／クマ／トリ／パンダ／アザラシ／食べ物／名前・名字／その他'));
      assert.equal(stampCategories.taste.length, 11);
      assert.equal(stampCategories.character.length, 13);
    }
    assert.match(consultationPrompt('reference', series, work), /画風（質感・雰囲気・色感）/);
  }
});

test('公開情報の新旧形式を受け取り、スタンプのカテゴリを販売情報へ出す', () => {
  const series = createSeries('sticker', { name: '鳥' });
  const work = createWork(series, { name: '試作', count: 8 });
  const old = { version: 1, workSetId: work.id, productType: 'sticker', titleJa: '鳥', titleEn: 'Bird' };
  const extended = { ...old, titleTh: 'นก', titleZhHant: '鳥兒', descriptionJa: '文', descriptionEn: 'Text', descriptionTh: 'คำ', descriptionZhHant: '說明', taste: '挨拶', character: 'トリ' };
  const previous = { ...publication(work), descriptions: { ja: '保持' } };
  assert.equal(listingPatch(readListingJSON(JSON.stringify(old), work), previous).descriptions.ja, '保持');
  const data = readListingJSON(JSON.stringify(extended), work);
  assert.deepEqual(data, extended);
  const patch = listingPatch(data, previous);
  assert.equal(patch.titles.th, 'นก');
  assert.equal(patch.descriptions.zhHant, '說明');
  assert.match(salesText({ ...work, publication: patch }), /テイスト — 挨拶\nキャラクター — トリ/);
  assert.throws(() => readListingJSON(JSON.stringify({ ...extended, workSetId: '別作品' }), work), /一致/);
  assert.throws(() => readListingJSON(JSON.stringify({ ...extended, character: '未知' }), work), /選択肢/);
});

test('Phase 4の作品の状態・予定日・4言語・画像選択が従来形式で復元できる', async () => {
  const { default: JSZip } = await import('jszip');
  const { readFile } = await import('node:fs/promises');
  const { inspectBackup, exportBackup, duplicateBackup } = await import('../site/js/backup.mjs');
  const original = await readFile(new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url));
  const { series, work, images } = await inspectBackup(JSZip, new Blob([original]));
  work.status = 'reviewing';
  work.sales.plannedDate = '2026-12-20';
  const restored = duplicateBackup(await inspectBackup(JSZip, await exportBackup(JSZip, series, work, images))).works[0];
  assert.equal(restored.status, 'reviewing');
  assert.equal(restored.sales.plannedDate, '2026-12-20');
  assert.equal(restored.publication.titles.zhHant, '測試貼圖');
  assert.equal(restored.submission.tab.number, '001');
});

test('企画相談は設定の選択肢を示し、参照画像の相談文は現在値と未入力を区別する', async () => {
  const { newSeriesPrompt, referenceSheetPrompt } = await import('../site/js/consultation.mjs');
  const series = createSeries('emoji', { name: '相談用', style: '鉛筆線', color: '藍色' });
  const work = createWork(series, { name: '試作', count: 24, protagonist: 'motif',
    referenceMode: 'work', referenceRole: 'character' });
  const start = newSeriesPrompt('emoji');
  for (const word of ['文字が主役 text', '使わない none', 'この作品で使う work', 'キャラクターの特徴 character']) assert.ok(start.includes(word), word);
  const example = JSON.parse(start.slice(start.indexOf('{')));
  assert.deepEqual(example.set, { name: '作品セット名', count: 24, referenceMode: 'work' });
  assert.equal(example.series.protagonist, 'character');
  assert.equal(example.series.referenceRole, 'character');
  const text = referenceSheetPrompt(series, work);
  for (const word of ['質感：鉛筆線', '色調：藍色', '線：未設定。生成前に相談して決める',
    '6〜8点', '再生成は最大2回まで', '端末に保存']) assert.ok(text.includes(word), word);

});

test('参照画像の相談文の末尾は使用設定に対応する', async () => {
  const { referenceSheetPrompt } = await import('../site/js/consultation.mjs');
  const series = createSeries('sticker', { name: '検証' });
  const work = createWork(series, { name: '検証セット', count: 8 });
  const lastLine = work => referenceSheetPrompt(series, work).split('\n').at(-1);
  assert.match(lastLine(), /シリーズ共通参照画像に登録します。$/);
  assert.match(lastLine({ ...work, referenceMode: 'series' }), /シリーズ共通参照画像に登録します。$/);
  assert.match(lastLine({ ...work, referenceMode: 'work' }), /セット専用参照画像に登録します。$/);
  assert.match(lastLine({ ...work, referenceMode: 'both' }), /共有する見本はシリーズ共通参照画像に、この作品だけの見本はセット専用参照画像に登録します。$/);
  assert.match(lastLine({ ...work, referenceMode: 'none' }), /使用しない設定.*使用設定を変更したとき/);
});

test('単一キャラが明記されたキャラクター作品だけに造形の追記を出す', () => {
  const series = createSeries('sticker', {
    name: 'テスト', color: '赤', line: '細い線', ng: '強い光沢',
    rules: '質感：ざら紙\n色調：淡い青\n雰囲気の参照先：昔の絵本\n登場キャラ数：１\nキャラクター造形：丸い鳥'
  });
  series.protagonist = 'character';
  const work = createWork(series, { name: '鳥', count: 8 });
  work.designs[0].motif = '木の実';
  const prompt = () => consultationPrompt('reference', series, work);
  for (const value of ['質感：ざら紙', '色調：淡い青', '雰囲気の参照先：昔の絵本', '線：細い線', '強い光沢', '木の実',
    'キャラクター：丸い鳥', '正面・横向き・表情4種', '三面図やポーズ集は作らない']) assert.ok(prompt().includes(value), value);
  work.protagonist = 'motif';
  assert.doesNotMatch(prompt(), /正面・横向き/);
  work.protagonist = 'inherit';
  series.characterDesign.text = '登場キャラ数：2';
  assert.doesNotMatch(prompt(), /丸い鳥|正面・横向き/);
  series.characterDesign.text = '';
  series.settings.rules = '';
  assert.doesNotMatch(prompt(), /正面・横向き/);
});

test('既存の画風・世界観・固定色・補足を使い、未設定とテンプレートの空欄を質問にする', () => {
  const series = createSeries('sticker', { name: '森', style: '水彩', rules:
    '世界観：雨上がりの森\n固定色：藍色と生成り\n補足：紙の白さを残す\n線：{線}\n禁止事項：{禁止事項}' });
  const text = consultationPrompt('reference', series);
  for (const value of ['質感：水彩', '色調：藍色と生成り', '雰囲気の参照先：雨上がりの森', '制作の補足：紙の白さを残す',
    '線：未設定。生成前に相談して決める', '作品固有の禁止事項は未設定。生成前に相談して決める']) assert.ok(text.includes(value), value);
  assert.doesNotMatch(text, /[{｛][^}｝]+[}｝]/);
});

test('企画相談は実物で画風を選び、作業名と一括設計で進め、提出準備で正式タイトルを決める', async () => {
  const { newSeriesPrompt } = await import('../site/js/consultation.mjs');
  const series = createSeries('sticker', { name: '作業名' });
  const work = createWork(series, { name: '日常返事', count: 8 });
  for (const prompt of [newSeriesPrompt('sticker'), consultationPrompt('design', series, work)]) {
    assert.match(prompt, /画風は決まっていますか.*同じ文言.*見本画像を2枚.*選んだ見本.*モチーフ違い/);
    assert.doesNotMatch(prompt, /単発かシリーズか/);
    assert.match(prompt, /大きな分岐だけ.*Yes\/Noまたは2択/);
    assert.match(prompt, /一覧を見せて最終確認を求めない.*画像を見てから/);
  }
  assert.match(newSeriesPrompt('sticker'), /作業名.*自動で付けて.*一度伝え、返答を待たず/);
  assert.match(listingPrompt(series, work), /正式タイトルを決める.*販売タイトルと説明文を一緒に/);
});

test('別画風の相談文は途中の個別設計を読み取り専用で含め、未記入の番号を補える', async () => {
  const { restylePrompt } = await import('../site/js/consultation.mjs');
  const series = createSeries('sticker', { name: '既存' });
  const work = createWork(series, { name: '返事', count: 16 });
  work.designs[1].phrase = 'ありがとう\nまたね';
  work.designs[1].usageScene = 'お礼';
  work.designs[1].composition = '手を振る';
  const before = structuredClone(work);
  const prompt = restylePrompt(work);
  assert.match(prompt, /作品の個数：16個/);
  assert.match(prompt, /既存作品を上書きせず、新規作品として取り込める設計JSON/);
  assert.match(prompt, /既存の画像と旧画風の参照画像は引き継ぎません/);
  assert.match(prompt, /空欄や未着手の番号/);
  const line = prompt.split('\n').find(line => line.startsWith('{"番号"'));
  assert.deepEqual(JSON.parse(line), { 番号: '002', 文言: 'ありがとう\nまたね', 使用場面: 'お礼', 構図: '手を振る' });
  assert.equal(prompt.split('\n').filter(line => line.startsWith('{"番号"')).length, 1);
  assert.deepEqual(work, before);
});

test('新規企画と既存作品の設計相談に、年齢感もまとめた登場人物の確認が1回だけ入る', async () => {
  const { newSeriesPrompt } = await import('../site/js/consultation.mjs');
  const series = createSeries('sticker', { name: '登場人物の検証' });
  const work = createWork(series, { name: '試作', count: 8 });
  for (const prompt of [newSeriesPrompt('sticker'), consultationPrompt('design', series, work)]) {
    assert.equal(prompt.match(/画風と同じく、登場人物の構成/g)?.length, 1);
    assert.match(prompt, /第一候補を、年齢感.*案でいい？.*一度だけ軽く確認/);
    assert.match(prompt, /回答済みならその内容を使い、こだわりがなければ第一候補/);
    assert.match(prompt, /series\.rules.*キャラクター造形.*series\.audience/);
  }
});
