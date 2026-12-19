import { dragPosition, movePosition } from '../site/js/image-gesture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import JSZip from 'jszip';
import { createSeries, createWork } from '../site/js/model.mjs';
import { batchFor, replaceBatch, pastBatches, imagePrompt, numberFromFile, registerImageRows, reviseFrame, reviewImage, defaultFrame, automaticShrink, canShrinkImage } from '../site/js/production.mjs';
import { foreground, placement, sheetCell } from '../site/js/image-pixels.mjs';
import { encodePNG } from '../site/js/image-png.mjs';
import { exportBackup, inspectBackup, duplicateBackup } from '../site/js/backup.mjs';

function fixture(type = 'sticker') {
  const series = createSeries(type, { name: '鳥シリーズ', background: '透明', audience: '友人' });
  const work = createWork(series, { name: '検証作品', count: type === 'sticker' ? 16 : 24 });
  work.designs.slice(0, 10).forEach(item => { item.complete = true; item.phrase = '挨拶'; });
  return { series, work };
}
test('バッチは完了番号から最大8件を編成し、同じ配置と種別の余白を指示に含める', () => {
  for (const [type, margin] of [['sticker', /約10px/], ['emoji', /余白なし寄り/]]) {
    const { series, work } = fixture(type);
    work.designs[0].imageId = 'registered';
    const batch = batchFor(work);
    assert.deepEqual(batch.numbers, ['002','003','004','005','006','007','008','009']);
    assert.equal(batchFor(work, 3).numbers.length, 3);
    const prompt = imagePrompt(series, work, batch.numbers, batch);
    for (const pattern of [margin, /4列×2行/, /白または透明/, /想定購入者 — 友人/, /008/, /モチーフ/]) assert.match(prompt, pattern);
  }
});

test('バラ画像の番号を形式とセット範囲で推定する', () => {
  const { work } = fixture();
  for (const name of ['001.png', '01.png', '1.JPG']) assert.equal(numberFromFile(name, work), '001');
  for (const name of ['未知.png', '025.png', '000.png']) assert.equal(numberFromFile(name, work), '');
});

test('外部の白だけを透過し、絵の中の白を保持する', () => {
  const data = new Uint8ClampedArray(7 * 7 * 4).fill(255);
  for (let y = 2; y <= 4; y++) for (let x = 2; x <= 4; x++) {
    if (x !== 3 || y !== 3) data[(y * 7 + x) * 4] = 0;
  }
  assert.deepEqual(foreground(data, 7, 7, defaultFrame), { x: 2, y: 2, w: 3, h: 3, count: 9 });
  assert.equal(data[3], 0);
  assert.equal(data[(3 * 7 + 3) * 4 + 3], 255);
  assert.equal(foreground(new Uint8ClampedArray(28), 7, 1, defaultFrame), null);
});

test('セル分割で端数を失わず、スタンプは拡大や移動後も実寸の線から10px内側に収める', () => {
  assert.deepEqual(sheetCell(401, 201, 4, 2, 7), { x: 300, y: 100, w: 101, h: 101 });
  const frame = placement('sticker', { w: 700, h: 200 }, { scale: 3, x: 100, y: -500 });
  assert.equal(frame.width, 370);
  assert.equal(frame.height, 320);
  assert.ok(frame.x >= 10 && frame.y >= 10 && frame.x + frame.w <= 360.001 && frame.y + frame.h <= 310.001);
  assert.equal(placement('emoji', { w: 200, h: 200 }, defaultFrame).width, 180);
});

test('PNG出力は実寸・RGB+α・96dpiと画素値を保持する', async () => {
  for (const [width, height] of [[180,180],[370,320]]) {
    const data = new Uint8ClampedArray(width * height * 4);
    data.set([10, 20, 30, 255], 0);
    const png = Buffer.from(await (await encodePNG(data, width, height)).arrayBuffer());
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
    assert.equal(png[25], 6);
    const density = png.indexOf('pHYs');
    assert.equal(png.readUInt32BE(density + 4), 3780);
    const idat = png.indexOf('IDAT');
    const raw = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    assert.deepEqual([...raw.slice(0, 6)], [0, 10, 20, 30, 255, 0]);
  }
});

test('差し替え履歴と画像参照の共有、判定・調整・旧v1形式への同梱', async () => {
  const { series, work } = fixture();
  const blob = new Blob(['original'], { type: 'image/png' });
  const files = [{ blob, width: 200, height: 100, name: 'sheet.png' }];
  const crop = { x: 0, y: 0, w: 100, h: 100 };
  const valid = { blank: false, warnings: [] };
  const initial = registerImageRows(work, files, ['001','002'].map(number => ({ number, source: 0, crop, result: valid })), 'sheet');
  assert.equal(initial.images.length, 1);
  const [first, second] = initial.work.designs;
  assert.equal(first.imageId, second.imageId);
  assert.throws(() => reviewImage(first, 'ok', { blank: true }), /空白/);
  assert.throws(() => reviewImage(first, 'ok', { error: 'failed' }), /チェックをやり直す/);
  assert.equal(reviewImage(first, 'ok', { error: 'failed' }, true).imageReview, 'ok');
  const strokes = [
    { layer: 1, mode: 'erase', size: 5, points: [{ x: 10, y: 10 }] },
    { layer: 1, mode: 'restore', size: 2, points: [{ x: 10, y: 10 }] }
  ];
  initial.work.designs[0] = reviewImage(first, 'ok', valid);
  initial.work.designs[1] = reviseFrame(second, { strokes });
  initial.work.lastImageNumber = '002';
  initial.work.imageBatch = batchFor(work, 'all', true);
  initial.work.imageBatchHistory = [batchFor(work)];
  const replacement = registerImageRows(initial.work, files, [{ number: '001', source: 0, crop, result: valid }], 'loose');
  assert.equal(replacement.images.length, 1);
  assert.equal(replacement.work.designs[0].imageProduction.reviewHistory.at(-1).from, 'ok');
  assert.equal(replacement.work.designs[0].imageReview, 'pending');
  replacement.work.designs[0] = reviseFrame(replacement.work.designs[0], { x: 12, scale: 1.3 });
  const saved = await exportBackup(JSZip, series, replacement.work, [...initial.images, ...replacement.images]);
  const restored = duplicateBackup(await inspectBackup(JSZip, saved));
  const item = restored.works[0].designs[0];
  assert.equal(restored.works[0].schemaVersion, 1);
  assert.equal(item.imageProduction.settings.scale, 1.3);
  assert.equal(item.imageReview, 'pending');
  const restoredWork = restored.works[0];
  assert.equal(restoredWork.lastImageNumber, '002');
  assert.deepEqual(restoredWork.imageBatch, initial.work.imageBatch);
  assert.deepEqual(restoredWork.imageBatchHistory, initial.work.imageBatchHistory);
  const preserved = restoredWork.designs[1];
  assert.deepEqual(preserved.imageProduction.settings.strokes, strokes);
  assert.deepEqual(preserved.imageProduction.sourceCrop, crop);
  assert.equal(await restored.images.find(image => image.id === preserved.imageId).original.text(), 'original');
  assert.equal(await restored.images.find(image => image.id === item.imageId).original.text(), 'original');
});

test('Phase 1の公開コミットが生成したZIPの参照画像・履歴を維持する', async () => {
  const data = await readFile(new URL('./fixtures/phase-1-v1.zip', import.meta.url));
  const old = await inspectBackup(JSZip, new Blob([data]));
  const restored = duplicateBackup(old);
  assert.equal(restored.series[0].characterDesign.text, '丸い鳥');
  assert.equal(restored.works[0].designs[0].history[0].source, 'manual');
  assert.equal(restored.works[0].designs[0].imageProduction, undefined);
  assert.equal(restored.series[0].imageIds[0], restored.images[0].id);
  assert.equal(restored.images[0].original.type, 'image/png');
});

test('40件を8件ずつに分け、残数・1枚指定・旧配置を扱う', () => {
  const { series } = fixture();
  const work = createWork(series, { name: '全40件', count: 40 });
  work.designs.forEach(item => { item.complete = true; });
  const all = batchFor(work, 'all', true);
  assert.deepEqual(all.sheets.map(sheet => sheet.numbers.length), [8,8,8,8,8]);
  assert.equal(all.sheets[4].numbers.at(-1), '040');
  assert.deepEqual(batchFor(work, 4, true).sheets[0], { numbers: ['001','002','003','004'], cols: 2, rows: 2 });
  assert.equal(batchFor(work, 'all', true, true).sheets[0].cols, 5);
  const legacy = { count: 4, numbers: ['001','002','003','004'], cols: 1, rows: 4 };
  assert.deepEqual(batchFor({ ...work, imageBatch: legacy }).sheets[0], { numbers: legacy.numbers, cols: 1, rows: 4 });
  work.designs[0].imageId = 'registered';
  assert.equal(batchFor(work, 'all', true).numbers[0], '002');
});

test('ドラッグの座標換算は縮小表示と倍率に対応し、スタンプは表示位置から余白内で動く', () => {
  const settings = { ...defaultFrame, x: 4, y: -5, scale: 1.5 };
  const frame = placement('emoji', { w: 100, h: 100 }, settings);
  assert.deepEqual(dragPosition('emoji', frame, settings, 18, -9, .5), { x: 24, y: -15 });
  const old = { ...defaultFrame, x: 300 };
  const stamp = placement('sticker', { w: 20, h: 300 }, old);
  assert.deepEqual(dragPosition('sticker', stamp, old, -4, 0, .5), { edgePlacement: true, x: 158.4, y: 0 });
  const dimensions = { w: 20, h: 300 };
  const edge = movePosition('sticker', stamp, old, 16, 0);
  const edgeFrame = placement('sticker', dimensions, { ...old, ...edge });
  assert.deepEqual(movePosition('sticker', edgeFrame, edge, 16, 0), edge);
  assert.deepEqual(movePosition('sticker', edgeFrame, edge, -4, 0), { edgePlacement: true, x: 172.4, y: 0 });
});

test('一括縮小は余白から倍率を計算し、縮小設定は旧形式のバックアップに任意項目として保存する', async () => {
  const old = new Blob([await readFile(new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url))]);
  const { series, work, images } = await inspectBackup(JSZip, old);
  const item = { ...work.designs[0], imageReview: 'pending' };
  assert.equal(item.imageProduction.settings.compositionScale, undefined);
  assert.equal(canShrinkImage(item), true);
  assert.equal(canShrinkImage({ ...item, imageReview: 'ok' }), false);
  assert.equal(canShrinkImage(reviseFrame(item, { x: 4 })), false);
  assert.equal(automaticShrink('sticker', { edge: true, width: 370, height: 320, margins: [7, 0, 9, 5] }), .93);
  assert.equal(automaticShrink('emoji', { edge: false, width: 180, height: 180, margins: [4, 4, 4, 4] }), null);
  work.designs[0] = reviseFrame(item, { compositionScale: .93 });
  assert.equal(canShrinkImage(work.designs[0]), false);
  const restored = duplicateBackup(await inspectBackup(JSZip, await exportBackup(JSZip, series, work, images)));
  assert.equal(restored.works[0].schemaVersion, 1);
  assert.equal(restored.works[0].designs[0].imageProduction.settings.compositionScale, .93);
  work.designs[0].imageProduction.settings.compositionScale = 1.1;
  await assert.rejects(async () => {
    await inspectBackup(JSZip, await exportBackup(JSZip, series, work, images));
  }, /画像全体の縮小率が不正/);
});

test('明記された複数の登場人物だけに別人指示を出し、参照元の人物を固定しない', async () => {
  const { createSeries, createWork } = await import('../site/js/model.mjs');
  const { imagePrompt } = await import('../site/js/production.mjs');
  const series = createSeries('sticker', { name: '人物検証' });
  const work = createWork(series, { name: '試作', count: 8, referenceMode: 'work', referenceRole: 'character' });
  const prompt = (corrections = false) => imagePrompt(series, work, ['001'], { cols: 1, rows: 1 }, corrections);
  series.settings.rules = '登場人物の構成：複数の成人女性のみ';
  for (const correction of [false, true]) {
    const text = prompt(correction);
    assert.match(text, /各セルは別人として描いてください/);
    assert.match(text, /質感・色・線・印刷感の基準であり、人物の同一性は引き継がない/);
    assert.doesNotMatch(text, /キャラクターの特徴を固定してください/);
    assert.match(text, /各セルは別人[^\n]*\n参照するのは画風（質感・色・線・印刷感）だけです。顔の向き・視線・首の角度・ポーズは、参照画像ではなく各番号の指定を優先/);
  }
  work.characterDesign = { text: '登場キャラ数：１' };
  assert.doesNotMatch(prompt(), /各セルは別人/);
  assert.match(prompt(), /キャラクターの特徴を固定してください/);
  for (const mode of ['work', 'series', 'both']) {
    work.referenceMode = mode;
    assert.match(prompt(), /顔の向き・視線・首の角度・ポーズは、参照画像ではなく各番号の指定を優先/);
    assert.match(prompt(), /参照画像の人物の向きや視線を全セルに繰り返さない/);
  }
  work.referenceMode = 'none';
  assert.doesNotMatch(prompt(), /首の角度|参照画像の人物の向き/);
  work.referenceMode = 'work';
  work.characterDesign = {};
  series.settings.rules = '登場人物の構成：成人女性のみ';
  assert.doesNotMatch(prompt(), /各セルは別人/);
  series.settings.rules = '登場キャラ数：３人';
  assert.match(prompt(), /各セルは別人/);
  series.characterDesign.text = '登場人物の人数：2人';
  assert.doesNotMatch(prompt(), /各セルは別人/);
  series.settings.rules = '';
  assert.match(prompt(), /各セルは別人/);
});

test('一括配置は調整済みを既定で除外し、プレビューでは設定を変更しない', async () => {
  const { canPlaceImage, placementPatch, settingsFor, reviseFrame } = await import('../site/js/production.mjs');
  const { placement } = await import('../site/js/image-pixels.mjs');
  const item = { imageId: 'image', imageReview: 'ok' };
  assert.ok(canPlaceImage(item));
  assert.ok(!canPlaceImage({}, true));
  for (const patch of [{ scale: .9 }, { x: 1 }, { y: -1 }, { compositionScale: .9, manualPosition: true }, { edgePlacement: true }]) {
    const adjusted = reviseFrame(item, patch);
    assert.ok(!canPlaceImage(adjusted));
    assert.ok(canPlaceImage(adjusted, true));
  }
  assert.ok(canPlaceImage(reviseFrame(item, { compositionScale: .9 })));
  assert.ok(canPlaceImage(reviseFrame(item, { scale: 1.2, manualPosition: false })));
  for (const type of ['sticker', 'emoji']) {
    const source = { w: 100, h: 80 };
    const settings = { ...settingsFor(item), scale: .7, x: 3, y: -2 };
    settings.compositionScale = .8;
    const frame = placement(type, source, settings);
    frame.artwork = { x: 7, y: 13, w: frame.w - 20, h: frame.h - 30 };
    for (const [key, fx, fy] of [['bottomLeft',0,1], ['bottomRight',1,1], ['topLeft',0,0], ['topRight',1,0], ['center',.5,.5]]) {
      const patch = placementPatch(frame, key, settings);
      const next = placement(type, source, { ...settings, ...patch });
      const scale = settings.compositionScale;
      assert.ok(Math.abs((next.x + frame.artwork.x) * scale + frame.width * .1
        - (10 + fx * (frame.width - frame.artwork.w * scale - 20))) < 1e-6);
      assert.ok(Math.abs((next.y + frame.artwork.y) * scale + frame.height * .1
        - (10 + fy * (frame.height - frame.artwork.h * scale - 20))) < 1e-6);
      assert.equal(placementPatch({ ...next, artwork: frame.artwork }, key, { ...settings, ...patch }), null);
      assert.equal(next.scale, frame.scale);
      assert.equal(settings.x, 3);
      assert.equal(reviseFrame({ ...item, imageProduction: { settings } }, patch).imageReview, 'pending');
      assert.equal(item.imageReview, 'ok');
    }
  }
});

test('一括OKは選択した全画像が判定済みで空白・エラーがない場合だけ可能', async () => {
  const { canBatchApprove, canSelectForOK } = await import('../site/js/production.mjs');
  assert.ok(canSelectForOK({ imageId: 'image' }));
  assert.ok(canSelectForOK({ imageId: 'image', imageReview: 'pending' }));
  assert.ok(!canSelectForOK({ imageId: 'image', imageReview: 'ok' }));
  assert.ok(!canSelectForOK({ imageId: 'image', imageReview: 'fix' }));
  const valid = { blank: false };
  assert.ok(canBatchApprove([valid, valid]));
  assert.ok(!canBatchApprove([]));
  for (const invalid of [undefined, { blank: true }, { error: 'failed' }]) {
    assert.ok(!canBatchApprove([valid, invalid]));
  }
});

test('再編成と復元は過去バッチを重複なく残し、登録済みでも配置と指示を復元できる', () => {
  const { series, work } = fixture();
  assert.deepEqual(pastBatches(work), []);
  const original = batchFor(work);
  const oneSheet = batchFor(work, 'all', true, true);
  const regrouped = replaceBatch(work, oneSheet);
  assert.deepEqual(pastBatches(regrouped), [original]);
  assert.equal(regrouped.imageBatch.sheets.length, 1);
  assert.equal(replaceBatch(regrouped, oneSheet), regrouped);

  const registered = { ...regrouped, designs: work.designs.map((item, index) => item.complete
    ? { ...item, imageId: 'image-' + index, imageReview: index % 2 ? 'ok' : 'pending',
      imageProduction: { settings: { textParts: [{ text: '保持' }] } } } : item) };
  const empty = batchFor(registered, 4, true);
  const current = replaceBatch(registered, empty);
  assert.deepEqual(pastBatches(current), [oneSheet, original]);
  const restored = replaceBatch(current, original);
  assert.deepEqual(batchFor(restored), original);
  assert.deepEqual(pastBatches(restored), [empty, oneSheet]);
  assert.equal(restored.designs, registered.designs);
  const [sheet] = batchFor(restored).sheets;
  assert.equal(sheet.numbers.every(number => restored.designs.find(item => item.number === number).imageId), true);
  assert.equal(imagePrompt(series, restored, sheet.numbers, sheet), imagePrompt(series, work, sheet.numbers, sheet));
  const back = replaceBatch(restored, empty);
  assert.deepEqual(batchFor(back), empty);
  assert.deepEqual(pastBatches(back), [oneSheet, original]);
  assert.equal(back.imageBatchHistory.length, 3);

  const legacy = { ...work, imageBatch: oneSheet, previousImageBatch: original };
  assert.deepEqual(pastBatches(legacy), [original]);
  const migrated = replaceBatch(legacy, original);
  assert.equal(Object.hasOwn(migrated, 'previousImageBatch'), false);
  assert.deepEqual(pastBatches(migrated), [oneSheet]);
  const sameLayout = { ...original, count: 'all' };
  assert.equal(replaceBatch(migrated, sameLayout).imageBatchHistory.length, 2);
});

test('復元したシートで登録済み番号を差し替え、未登録番号を同時に追加できる', async () => {
  const { firstImportSheet } = await import('../site/js/production.mjs');
  const { work } = fixture();
  const historical = batchFor(work, 'all', true);
  work.designs[0].imageId = 'old-image';
  work.designs[0].imageReview = 'fix';
  work.designs[2].imageId = 'untouched';
  work.designs[2].imageReview = 'ok';
  work.designs[2].imageProduction = { settings: { textParts: [{ text: '保持' }] } };
  work.imageIds = ['old-image', 'untouched'];
  const newer = replaceBatch({ ...work, imageBatch: historical }, batchFor(work, 4, true));
  const restored = replaceBatch(newer, pastBatches(newer)[0]);
  const plan = batchFor(restored);
  assert.equal(firstImportSheet(plan, new Set(['009'])), 1);
  assert.equal(firstImportSheet(plan, new Set()), 0);
  const [sheet] = plan.sheets;
  assert.deepEqual([sheet.cols, sheet.rows], [4, 2]);

  const output = registerImageRows(restored, [{ blob: new Blob(['sheet']), name: 'sheet.png' }], [
    { number: sheet.numbers[0], source: 0, crop: { x: 0, y: 0, width: 50, height: 50 } },
    { number: sheet.numbers[1], source: 0, crop: { x: 50, y: 0, width: 50, height: 50 } }
  ], 'sheet');
  const [replaced, added, untouched] = output.work.designs;
  assert.equal(replaced.imageReview, 'pending');
  assert.equal(replaced.imageProduction.origin, 'replacement');
  assert.equal(added.imageProduction.origin, 'sheet');
  assert.notEqual(replaced.imageId, 'old-image');
  assert.equal(replaced.imageId, added.imageId);
  assert.notDeepEqual(replaced.imageProduction.sourceCrop, added.imageProduction.sourceCrop);
  assert.equal(untouched, work.designs[2]);
  assert.equal(output.work.imageBatch, historical);
});

test('指定色の透過は囲まれた背景色も除去し、白い縁と内側の白を保つ', () => {
  const data = new Uint8ClampedArray(5 * 5 * 4);
  for (let i = 0; i < 25; i++) data.set([0, 255, 0, 255], i * 4);
  for (const index of [6, 7, 8, 11, 13, 16, 17, 18]) data.set([255, 255, 255, 255], index * 4);
  data.set([5, 249, 6, 255], 12 * 4);
  foreground(data, 5, 5, { backgroundColor: '#00FF00', threshold: 242 });
  assert.equal(data[3], 0);
  assert.equal(data[12 * 4 + 3], 0);
  for (const index of [6, 7, 8, 11, 13, 16, 17, 18]) assert.equal(data[index * 4 + 3], 255);
});

test('飛び番号の作り直し指示と履歴が同じ編成になり、二重登録されない', async () => {
  const { remakeBatch, rememberBatch } = await import('../site/js/production.mjs');
  const series = createSeries('sticker', { name: '試験' });
  const work = createWork(series, { name: '試験', count: 32 });
  work.backgroundColor = { name: '緑', hex: '#00FF00' };
  const batch = remakeBatch(['032', '027', '030']);
  assert.deepEqual(batch.sheets, [{ numbers: ['027', '030', '032'], cols: 3, rows: 1 }]);
  assert.deepEqual([remakeBatch(work.designs.slice(0, 8).map(item => item.number)).cols,
    remakeBatch(work.designs.slice(0, 8).map(item => item.number)).rows], [4, 2]);
  const saved = rememberBatch(work, batch);
  assert.equal(rememberBatch(saved, remakeBatch(['030', '027', '032'])), saved);
  const restored = replaceBatch(saved, pastBatches(saved)[0]);
  assert.equal(restored.designs, work.designs);
  assert.equal(batchFor(restored), batch);
  assert.match(imagePrompt(series, work, batch.numbers, batch, true), /3列×1行[\s\S]*背景は緑（#00FF00）/);
});

test('作り直しの直接リンクを開いても、現在の編成と別の履歴は保持される', async () => {
  const { batchKey, findSavedBatch, remakeBatch, rememberBatch } = await import('../site/js/production.mjs');
  const { routes } = await import('../site/js/router.mjs');
  const { work } = fixture();
  const first = remakeBatch(['003', '010']);
  const second = remakeBatch(['001', '002']);
  const withHistory = rememberBatch(rememberBatch(work, first), second);
  for (const batch of [first, second]) {
    const query = new URLSearchParams(routes.sheet(work, null, batchKey(batch)).split('?')[1]);
    assert.deepEqual(findSavedBatch(withHistory, query.get('batch')), batch);
  }
  assert.deepEqual(batchFor(withHistory), batchFor(work));
  assert.deepEqual(pastBatches(withHistory), [second, first]);
  assert.equal(rememberBatch(withHistory, first), withHistory);
  assert.equal(findSavedBatch(withHistory, 'missing'), undefined);
  assert.equal(pastBatches(replaceBatch(withHistory, first)).includes(first), false);
});

test('マゼンタと白の境目は無彩色の半透明にし、白と離れたピンクを保持する', () => {
  const data = new Uint8ClampedArray([
    255, 0, 255, 255, 255, 30, 255, 255, 255, 140, 255, 255,
    255, 242, 255, 255, 255, 255, 255, 255, 255, 140, 255, 255
  ]);
  foreground(data, 6, 1, { backgroundColor: '#FF00FF', threshold: 242 });
  assert.deepEqual([...data], [
    255, 0, 255, 0, 255, 30, 255, 0, 255, 255, 255, 140,
    255, 255, 255, 242, 255, 255, 255, 255, 255, 140, 255, 255
  ]);
});

test('作り直し済みの要修正を後続のまとまりへ合算せず、各履歴を再度選べる', async () => {
  const { batchKey, findSavedBatch, remakeBatch, rememberBatch, savedRemakeBatches, ungroupedFixNumbers } = await import('../site/js/production.mjs');
  const series = createSeries('sticker', { name: 'シリーズ' });
  let work = createWork(series, { name: '作品', count: 32 });
  const markFix = numbers => {
    work = { ...work, designs: work.designs.map(item => numbers.includes(item.number)
      ? { ...item, imageId: 'image-' + item.number, imageReview: 'fix' } : item) };
  };
  markFix(['010', '030']);
  const first = remakeBatch(ungroupedFixNumbers(work));
  work = rememberBatch(work, first);
  markFix(['001', '002']);
  const second = remakeBatch(ungroupedFixNumbers(work));
  assert.deepEqual(second.numbers, ['001', '002']);
  work = rememberBatch(work, second);
  assert.deepEqual(ungroupedFixNumbers(work), []);
  assert.deepEqual(savedRemakeBatches(work), [second, first]);
  assert.equal(findSavedBatch(work, batchKey(first)), first);
  assert.equal(findSavedBatch(work, batchKey(second)), second);
});

test('既定の生成編成は全対象を1枚にまとめ、保存済みの複数シート編成を保持する', () => {
  const { work } = fixture();
  assert.equal(batchFor(work, 16).sheets.length, 1);
  const legacy = batchFor(work, 16, true, false);
  assert.equal(legacy.sheets.length, 2);
  assert.equal(batchFor({ ...work, imageBatch: legacy }), legacy);
});

test('背景色を強く取ると暗い輪郭のマゼンタ混色だけを戻し、形と内側のピンクを保つ', () => {
  const width = 25, height = 19;
  const brown = [67, 34, 19];
  const magenta = [255, 0, 255];
  const expected = new Uint8ClampedArray(width * height * 4);
  const input = new Uint8ClampedArray(expected.length);
  const interior = new Map([[9 * width + 8, [245, 121, 183]], [10 * width + 12, [210, 54, 109]]]);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const radius = Math.hypot((x - 12) / 9, (y - 9) / 6);
    const coverage = radius <= .85 ? 1 : radius <= 1 ? .55 : 0;
    const rgb = interior.get(i) ?? brown;
    expected.set([...rgb, 255 * coverage], i * 4);
    input.set([...rgb.map((value, c) => value * coverage + magenta[c] * (1 - coverage)), 255], i * 4);
  }
  // Simulate uneven spill on the lower/right border that is outside the old fit tolerance.
  for (let i = 0; i < input.length; i += 4) {
    const pixel = i / 4;
    if (expected[i + 3] === 140 && (pixel % width > 12 || Math.floor(pixel / width) > 9)) {
      input[i] += 29;
      input[i + 2] -= 28;
    }
  }
  const standard = input.slice();
  const previousMaximum = input.slice();
  const strong = input.slice();
  foreground(previousMaximum, width, height, { backgroundColor: '#FF00FF', backgroundFringeStrength: 100 });
  foreground(standard, width, height, { backgroundColor: '#FF00FF' });
  foreground(strong, width, height, { backgroundColor: '#FF00FF', backgroundFringeStrength: 195 });
  let fringeCount = 0;
  for (let i = 0; i < input.length; i += 4) {
    const alpha = expected[i + 3];
    assert.equal(strong[i + 3], standard[i + 3]);
    if (alpha === 0) assert.equal(strong[i + 3], 0);
    else if (alpha === 255) assert.deepEqual(strong.slice(i, i + 4), expected.slice(i, i + 4));
    else {
      fringeCount++;
      assert.deepEqual([...strong.slice(i, i + 3)], brown);
      assert.notDeepEqual(strong.slice(i, i + 3), standard.slice(i, i + 3));
    }
  }
  assert.ok(fringeCount > 0);
  assert.notDeepEqual(previousMaximum, strong);
});

test('作品設定からレンダーへ強さを渡し、背景色未設定の作品には適用しない', async () => {
  const { renderSettings } = await import('../site/js/production.mjs');
  const { series, work } = fixture();
  const saved = { ...work, backgroundColor: { name: 'マゼンタ', hex: '#FF00FF' }, backgroundFringeStrength: 195 };
  assert.deepEqual(renderSettings(saved, defaultFrame), {
    ...defaultFrame, backgroundColor: '#FF00FF', backgroundFringeStrength: 195
  });
  assert.equal(renderSettings({ ...work, backgroundFringeStrength: 195 }, defaultFrame), defaultFrame);
  const backup = await exportBackup(JSZip, series, saved, []);
  const restored = await inspectBackup(JSZip, backup);
  assert.equal(restored.work.backgroundFringeStrength, 195);
});

test('端からの白抜きは濃い輪郭を越えず、外側のアンチエイリアスから白を除く', () => {
  const width = 9, height = 9;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const dark = [67, 34, 19];
  const pixel = (x, y) => (y * width + x) * 4;
  const set = (x, y, rgb, alpha = 255) => data.set([...rgb, alpha], pixel(x, y));
  const get = (x, y) => [...data.slice(pixel(x, y), pixel(x, y) + 4)];
  for (let y = 2; y <= 6; y++) for (let x = 2; x <= 6; x++) {
    if (x === 2 || x === 6 || y === 2 || y === 6) set(x, y, dark);
  }
  // Light contour coverage that previously passed the low white threshold.
  const edge = dark.map(c => Math.round(255 * .5 + c * .5));
  set(1, 4, edge);
  set(4, 7, edge);
  set(3, 2, [245, 244, 243]);
  const colors = [[140, 140, 140], [255, 255, 255], [250, 105, 170], [250, 220, 20], [100, 205, 235]];
  const interior = [[3, 3], [4, 3], [5, 3], [3, 5], [5, 5]];
  interior.forEach(([x, y], i) => set(x, y, colors[i]));
  foreground(data, width, height, { transparencyMode: 'edge-white', threshold: 128 });
  assert.equal(get(0, 0)[3], 0);
  for (const [x, y] of [[1, 4], [4, 7]]) {
    assert.deepEqual(get(x, y).slice(0, 3), dark);
    assert.ok(Math.abs(get(x, y)[3] - 128) < 2);
  }
  assert.deepEqual(get(2, 4), [...dark, 255]);
  assert.deepEqual(get(4, 5), [255, 255, 255, 255]);
  interior.forEach(([x, y], i) => assert.deepEqual(get(x, y), [...colors[i], 255]));
});
