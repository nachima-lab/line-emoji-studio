import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { pngChunk } from './fixtures/image-inputs.mjs';
import { createSeries, createWork, createImage, uuid } from '../site/js/model.mjs';
import { openDatabase, repository } from '../site/js/db.mjs';
import { encodePNG } from '../site/js/image-png.mjs';
import { bytesText, halfWidth, publication, textChecks, readListingJSON, tagSuggestions, measureChecks, limits,
  pngMetrics, pngFilename, submissionKey, submissionCheck } from '../site/js/submission.mjs';
import { numberFromFile } from '../site/js/production.mjs';
import { exportBackup, inspectBackup, duplicateBackup } from '../site/js/backup.mjs';

const fixture = (type = 'sticker') => {
  const series = createSeries(type, { name: '検証シリーズ' });
  return { series, work: createWork(series, { name: '検証作品', count: type === 'sticker' ? 8 : 24 }) };
};

test('半角換算の上限、コピーライトと登録用JSONの作品照合', () => {
  const { work } = fixture();
  assert.equal(halfWidth('Aｱ日é🙂'), 8);
  const info = { ...publication(work), titles: { ja: '日'.repeat(21) }, descriptions: { en: 'a'.repeat(161) },
    creator: '名'.repeat(26), copyright: '2026-名前' };
  assert.deepEqual(textChecks(info).filter(row => row.reasons.length).map(row => row.label),
    ['日本語タイトル','英語説明文','クリエイター名','コピーライト']);
  const payload = { version: 1, workSetId: work.id, productType: 'sticker', titleEn: 'Bird', titleJa: '鳥' };
  assert.deepEqual(readListingJSON(JSON.stringify(payload), work), payload);
  assert.throws(() => readListingJSON(JSON.stringify({ ...payload, workSetId: uuid() }), work), /一致しません/);
});

test('14カテゴリ683件の同梱マスターと、文言・場面だけに基づく候補', async () => {
  const { categories } = JSON.parse(await readFile(new URL('../site/line_emoji_tag_master.json', import.meta.url)));
  assert.equal(categories.length, 14);
  assert.equal(categories.flatMap(category => category.tags).length, 683);
  assert.deepEqual(tagSuggestions({ phrase: 'おはよう！', usageScene: '', motif: '存在しない' }, categories).slice(0, 1), ['おはよう']);
});

test('スタンプ2桁と切替・絵文字3桁・接尾辞付きの番号', () => {
  const { work } = fixture();
  assert.equal(pngFilename(work, '008'), '08.png');
  assert.equal(pngFilename({ ...work, submission: { digits: 3 } }, '008'), '008.png');
  assert.equal(pngFilename(fixture('emoji').work,'008'), '008.png');
  assert.equal(numberFromFile('002_edge_touch.png', work), '002');
  assert.equal(numberFromFile('0002_edge_touch.png', work), '');
});

test('PNGの実測値を読み、実サイズの容量超過を不合格にする', async () => {
  const { work } = fixture();
  const valid = await encodePNG(new Uint8ClampedArray(370 * 320 * 4), 370, 320);
  const extra = pngChunk('tEXt', Buffer.concat([Buffer.from('Fixture\0'), Buffer.alloc(limits.png, 65)]));
  const oversized = new Blob([valid.slice(0, -12), extra, valid.slice(-12)], { type: 'image/png' });
  const metrics = await pngMetrics(oversized, { transparent: true, blank: false, margins: [10,10,10,10] });
  assert.equal(metrics.width, 370);
  assert.equal(metrics.height, 320);
  assert.equal(metrics.dpi.toFixed(2), '96.01');
  assert.equal(metrics.rgb, true);
  const zip = new JSZip();
  for (let i = 0; i < 21; i++) zip.file(i + '.png', await oversized.arrayBuffer());
  const measuredZip = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  assert.ok(measuredZip.size > limits.emoji);
  for (const [kind, measured] of [['emoji', measuredZip.size], ['sticker', limits.sticker + 1]]) {
    const checks = measureChecks({ ...work, type: kind }, [{ name: '02.png', item: work.designs[1], metrics }], measured);
    assert.match(checks.find(row => row.label === 'PNG容量').reasons.join(' '), /02\.png.*1MB/);
    assert.ok(checks.find(row => row.label === 'ZIP容量').reasons.includes(bytesText(measured) + '。上限' + limits[kind] / 1e6 + 'MB'));
  }
});

test('チェックの実物と同じPNGだけでZIPを作り、画像や公開情報の変更で結果が古くなる', async () => {
  const { work } = fixture();
  work.submission = { tab: { number: '001' }, main: { number: '002' } };
  work.designs.forEach(item => { item.imageId = uuid(); item.imageReview = 'ok'; });
  const getImage = () => ({ original: new Blob(['synthetic']) });
  let sequence = 0;
  const checked = await submissionCheck(work, getImage, async request => {
    const [w, h] = request.accessory ?? [370, 320];
    return { png: await encodePNG(new Uint8ClampedArray(w * h * 4), w, h),
      result: { margins: [10,10,10,10], transparent: true, blank: false, hash: String(++sequence) } };
  }, JSZip, () => {});
  assert.ok(checked.report.checks.every(check => check.pass));
  assert.equal(checked.report.key, submissionKey(work));
  assert.notEqual(checked.report.key, submissionKey({ ...work, publication: { ...publication(work), creator: '変更' } }));
  const zip = await JSZip.loadAsync(await checked.zip.arrayBuffer());
  assert.deepEqual(Object.keys(zip.files), ['01.png','02.png','03.png','04.png','05.png','06.png','07.png','08.png','tab.png','main.png']);
  assert.deepEqual(await zip.file('01.png').async('uint8array'), new Uint8Array(await checked.records[0].png.arrayBuffer()));
});

test('DB接続を閉じた後に同じ保存を自動再試行し、保存済みの内容を読み込める', async () => {
  const db = await openDatabase('phase3-' + uuid());
  const repo = repository(db);
  const { series, work } = fixture();
  await repo.commit({ series: [series], works: [work] });
  db.close();
  await repo.commit({ works: [{ ...work, name: '再接続済み' }] });
  assert.equal(repo.reconnects, 1);
  assert.equal((await repo.load()).works[0].name, '再接続済み');
});

test('取込JSONの作品ID・専用画像のUUIDを再割当し、タグ・公開情報・画像選択をv1で復元', async () => {
  const { work, series } = fixture();
  const image = createImage(series.id, { workId: work.id, original: new Blob(['source'], { type: 'image/png' }) });
  work.imageIds.push(image.id);
  work.submission = { tab: { imageId: image.id }, main: { number: '001' }, recommended: ['001'] };
  work.publication = { ...publication(work), titles: { ja: '作品名' }, registration: { workSetId: work.id } };
  work.designs[0].tags = ['おはよう'];
  const zip = await exportBackup(JSZip, series, work, [image]);
  const restored = duplicateBackup(await inspectBackup(JSZip, zip));
  const copy = restored.works[0];
  assert.equal(copy.schemaVersion, 1);
  assert.equal(copy.submission.tab.imageId, restored.images[0].id);
  assert.equal(copy.publication.registration.workSetId, copy.id);
  assert.deepEqual(copy.designs[0].tags, ['おはよう']);
  assert.deepEqual(copy.submission.recommended, ['001']);
});

test('Phase 2公開コードが出力した画像と調整入りのZIPをそのまま復元', async () => {
  const buffer = await readFile(new URL('./fixtures/phase-2-v1.zip', import.meta.url));
  const restored = duplicateBackup(await inspectBackup(JSZip, new Blob([buffer])));
  const work = restored.works[0];
  assert.equal(work.submission, undefined);
  assert.equal(publication(work).price, 190);
  assert.equal(work.designs[0].imageId, restored.images[0].id);
  assert.equal(work.designs[0].imageProduction.settings.crop.w, 96);
});

test('スタンプの余白0pxを実測値付きの注意として扱い、提出を止めない', () => {
  const { work } = fixture();
  const metrics = { width: 370, height: 320, dpi: 96, rgb: true, transparent: true, bytes: 12_000, margins: [15, 12, 0, 14] };
  const records = work.designs.map(item => {
    item.imageId = uuid();
    item.imageReview = 'ok';
    return { item, name: pngFilename(work, item.number), metrics: { ...metrics, hash: item.number } };
  });
  records.push({ key: 'tab', name: 'tab.png', metrics: { ...metrics, width: 96, height: 74 } },
    { key: 'main', name: 'main.png', metrics: { ...metrics, width: 240, height: 240 } });
  const checks = measureChecks(work, records, 100_000);
  assert.ok(checks.every(check => check.pass));
  const margin = checks.find(check => check.label === '余白');
  assert.equal(margin.advisory, true);
  assert.match(margin.reasons[0], /01\.png.*0px/);
});
