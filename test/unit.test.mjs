import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createSeries, createWork, createImage, specs, seriesFields, designFields, uuid } from '../site/js/model.mjs';
import { openDatabase, repository } from '../site/js/db.mjs';
import { createSaveQueue } from '../site/js/save.mjs';
import { exportBackup, inspectBackup, validateManifest, duplicateBackup } from '../site/js/backup.mjs';

const fixture = () => {
  const series = createSeries('sticker', { name: '検証シリーズ' });
  const work = createWork(series, { name: '検証作品', count: 8 });
  return { series, work };
};
function memoryJournal() {
  const map = new Map();
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: key => map.delete(key)
  };
}
async function makeRepo() {
  const name = 'test-' + uuid();
  const db = await openDatabase(name);
  return { name, db, repo: repository(db) };
}

test('系列の13キー・透明背景・必須名', () => {
  const { series } = fixture();
  assert.deepEqual(Object.keys(series.settings), Object.keys(seriesFields));
  assert.equal(Object.keys(series.settings).length, 13);
  assert.equal(series.settings.background, '透明');
  assert.throws(() => createSeries('emoji', { name: ' \n' }), /シリーズ名/);
  assert.throws(() => createSeries('unknown', { name: 'x' }), /制作種別/);
});

for (const [type, { counts }] of Object.entries(specs)) {
  for (const count of counts) {
    test(type + ' ' + count + '個のレコード・番号・UUID', () => {
      const series = createSeries(type, { name: '検証' });
      const work = createWork(series, { name: '作品', count });
      assert.equal(work.count, count);
      assert.equal(work.designs.length, count);
      assert.equal(new Set(work.designs.map(row => row.id)).size, count);
      for (const [index, design] of work.designs.entries()) {
        assert.match(design.id, /^[0-9a-f-]{36}$/);
        assert.equal(design.number, String(index + 1).padStart(3, '0'));
        assert.equal(designFields.length, 16);
        for (const key of designFields) assert.equal(design[key], '');
      }
      assert.throws(() => createWork(series, { name: '作品', count: String(count) }), /個数/);
    });
  }
}

test('トランザクション完了後に再接続して保存内容を取得', async () => {
  const { name, db, repo } = await makeRepo();
  const { series, work } = fixture();
  await repo.commit({ series: [series], works: [work] });
  db.close();
  const reopened = await openDatabase(name);
  assert.deepEqual((await repository(reopened).load()).works, [work]);
  reopened.close();
});

test('連続保存を直列化し最後の値が残る', async () => {
  const { repo, db } = await makeRepo();
  const { series } = fixture();
  const states = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const slow = { commit: async (...args) => { await gate; return repo.commit(...args); } };
  const queue = createSaveQueue({ repo: slow, journal: memoryJournal(), notify: state => states.push(state) });
  queue.stage('series', series);
  const saving = queue.flush();
  const edited = { ...series, settings: { ...series.settings, rules: '最新' } };
  queue.stage('series', edited);
  assert.equal(states.at(-1).state, 'saving');
  assert.equal(states.at(-1).lastSaved, null);
  release();
  await saving;
  await queue.drain();
  assert.equal(states.at(-1).state, 'saved');
  assert.ok(states.at(-1).lastSaved);
  assert.deepEqual((await repo.load()).series, [edited]);
  db.close();
});

test('失敗時は書き込みを中断し再読込後に未保存と失敗理由を回復', async () => {
  const { repo, db } = await makeRepo();
  const journal = memoryJournal();
  const { series } = fixture();
  let state;
  const options = { repo, journal, notify: value => { state = value; } };
  const queue = createSaveQueue(options);
  queue.failNext();
  queue.stage('series', series);
  assert.equal(await queue.flush(), false);
  assert.equal(state.state, 'failed');
  const committed = await repo.load();
  assert.deepEqual(committed.series, []);
  const restored = createSaveQueue(options);
  const applied = [];
  restored.recover((store, row) => applied.push({ store, row }), committed);
  assert.equal(state.state, 'failed');
  assert.match(state.failure, /中断/);
  assert.deepEqual(applied, [{ store: 'series', row: series }]);
  assert.equal(await restored.drain(), true);
  assert.deepEqual((await repo.load()).series, [series]);
  assert.equal(journal.getItem('pending'), null);
  db.close();
});

test('画像なしZIPに全設計と自由文を収録', async () => {
  const { series, work } = fixture();
  work.designs[0].text = '自由文';
  work.designs[0].priority = '旧形式の最優先';
  work.designs[0].history.push({ before: '旧', after: '新' });
  const file = await exportBackup(JSZip, series, work, []);
  const copy = await inspectBackup(JSZip, file);
  assert.deepEqual(copy, { series, work, images: [] });
});

test('画像付きZIPでBlobと原画・参照・個別設計の参照を複製', async () => {
  const { series, work } = fixture();
  const original = new Blob(['test pixels'], { type: 'image/png' });
  const image = createImage(series.id, { original, workId: work.id });
  image.submissionPng = original;
  image.offset.x = 15;
  const ref = createImage(series.id, { original, role: 'reference' });
  work.imageIds.push(image.id);
  series.imageIds.push(ref.id);
  work.designs[0].imageId = image.id;
  const parsed = await inspectBackup(JSZip, await exportBackup(JSZip, series, work, [image, ref]));
  const copy = duplicateBackup(parsed);
  assert.notEqual(copy.series[0].id, series.id);
  assert.notEqual(copy.works[0].id, work.id);
  assert.notEqual(copy.works[0].designs[0].id, work.designs[0].id);
  assert.notEqual(copy.images[0].id, parsed.images[0].id);
  assert.equal(copy.works[0].designs[0].number, '001');
  const restoredImage = copy.images.find(row => row.id === copy.works[0].designs[0].imageId);
  assert.equal(restoredImage.workId, copy.works[0].id);
  assert.equal(restoredImage.offset.x, 15);
  assert.equal(await restoredImage.original.text(), 'test pixels');
  assert.equal(await restoredImage.submissionPng.text(), 'test pixels');
  const { repo, db } = await makeRepo();
  await repo.commit(copy, { insert: true });
  assert.equal((await repo.load()).images[0].original.size, original.size);
  db.close();
});

test('異常ZIP・異常JSON・未対応schemaVersion・不正な個別設計を拒否', async () => {
  await assert.rejects(inspectBackup(JSZip, new Blob(['bad zip'])), /ZIPを読み込めません/);
  const invalid = new JSZip().file('design.json', '[');
  await assert.rejects(inspectBackup(JSZip, await invalid.generateAsync({ type: 'blob' })), /JSONとして/);
  const data = { ...fixture(), format: 'line-emoji-studio-backup', schemaVersion: 2, images: [] };
  assert.throws(() => validateManifest(data), /schemaVersion/);
  data.schemaVersion = 1;
  data.work.designs[1].number = '001';
  assert.throws(() => validateManifest(data), /表示番号/);
});

test('重複取り込みで既存作品を保持し衝突・途中失敗は全件ロールバック', async () => {
  const { repo, db } = await makeRepo();
  const { series, work } = fixture();
  await repo.commit({ series: [series], works: [work] });
  const copy = duplicateBackup({ series, work, images: [] });
  await assert.rejects(repo.commit(copy, { insert: true, fail: true }), /中断/);
  assert.equal((await repo.load()).series.length, 1);
  await assert.rejects(repo.commit({ series: copy.series, works: [work] }, { insert: true }), { name: 'ConstraintError' });
  assert.equal((await repo.load()).series.length, 1);
  await repo.commit(copy, { insert: true });
  const final = await repo.load();
  assert.equal(final.works.length, 2);
  assert.deepEqual(final.works.find(row => row.id === work.id), work);
  db.close();
});
