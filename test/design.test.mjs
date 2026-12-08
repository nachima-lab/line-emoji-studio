import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { createSeries, createWork } from '../site/js/model.mjs';
import { parseDesign, previewDesign, applyDesign, appendDesignChange, designDocument, parseSeriesPaste } from '../site/js/design.mjs';
import { inspectBackup } from '../site/js/backup.mjs';

const fixture = (type = 'sticker', count = 8) => {
  const series = createSeries(type, { name: '検証シリーズ' });
  const work = createWork(series, { name: '検証作品', count });
  return { series, work };
};
const input = (name = 'sticker-8') => readFile(new URL('./fixtures/' + name + '.json', import.meta.url), 'utf8');

for (const [type, count] of [['emoji', 24], ['sticker', 8]]) {
  test(type + ' 全番号の取込・履歴・UUID・完全版の往復', async () => {
    const { series, work } = fixture(type, count);
    const text = await input(type + '-' + count);
    const updated = applyDesign(previewDesign(text, series, work), new Set());
    assert.equal(updated.work.designs.filter(item => item.complete).length, count);
    assert.equal(updated.work.designs[1].noText, true);
    assert.deepEqual(updated.work.designs.map(item => item.id), work.designs.map(item => item.id));
    assert.ok(updated.work.designs.every(item => item.history[0].source === 'import' &&
      item.history[0].changes.some(change => change.key === 'phrase' && change.from === '')));
    assert.deepEqual(designDocument(updated.series, updated.work), JSON.parse(text));
  });
}

test('部分更新で項目と省略番号を保持し、同じ編集も履歴を増やさない', async () => {
  const { series, work } = fixture();
  const text = await input();
  const loaded = applyDesign(previewDesign(text, series, work), new Set());
  const item = appendDesignChange(loaded.work.designs[0], { phrase: '手動' }, 'manual', 'focus');
  const grouped = appendDesignChange(item, { phrase: '手動で編集' }, 'manual', 'focus');
  assert.deepEqual(grouped.history.at(-1).changes, [{ key: 'phrase', from: '検証001', to: '手動で編集' }]);
  assert.equal(grouped.history.length, item.history.length);
  assert.equal(appendDesignChange(grouped, { phrase: '手動で編集' }, 'manual'), grouped);
  const edited = { ...loaded.work, designs: [grouped, ...loaded.work.designs.slice(1)] };
  const patch = designDocument(loaded.series, edited, new Set(['001']));
  patch.series.name = '別の名前';
  patch.set.name = '別の作品';
  patch.emojis[0].phrase = '保持される取込値';
  patch.emojis[0].motif = '反映されるモチーフ';
  const plan = previewDesign(JSON.stringify(patch), loaded.series, edited);
  const result = applyDesign(plan, new Set(['001:phrase', 'series:name', 'set:name']));
  assert.equal(result.series, loaded.series);
  assert.equal(result.work.name, edited.name);
  assert.equal(result.work.designs[0].phrase, '手動で編集');
  assert.equal(result.work.designs[0].motif, '反映されるモチーフ');
  assert.equal(result.work.designs[1], edited.designs[1]);
  assert.deepEqual(result.work.designs[0].history.at(-1).changes.map(change => change.key), ['motif']);
});

test('初回の不足番号とJSON構文・キー・範囲・重複・個数・空値を特定', async () => {
  const { work } = fixture();
  const text = await input();
  const raw = JSON.parse(text);
  const rejects = (mutate, pattern) => {
    const sample = structuredClone(raw);
    mutate(sample);
    assert.throws(() => parseDesign(JSON.stringify(sample), work), pattern);
  };
  assert.throws(() => parseDesign('```json\n' + text + '\n```', work), /構文エラー[\s\S]*コードブロック/);
  assert.throws(() => parseDesign('{"emojis":[]}', work), /series、set/);
  rejects(value => { value.stamps = value.emojis; delete value.emojis; }, /配列キーは emojis/);
  rejects(value => { value.emojis.pop(); }, /不足番号 — 008/);
  rejects(value => { value.emojis[0].number = '1'; }, /3桁/);
  rejects(value => { value.emojis[0].number = '009'; }, /009：番号がこのセットの範囲外/);
  rejects(value => { value.emojis[1].number = '001'; }, /001：番号が重複/);
  rejects(value => { value.set.count = 16; }, /個数が一致/);
  rejects(value => { delete value.emojis[0].text; }, /001：text がありません/);
  rejects(value => { value.emojis[2].mainColor = ''; value.emojis[2].subColor = null; }, /003：mainColor が空文字[\s\S]*003：subColor が null/);
  rejects(value => { delete value.series.style; }, /series：style がありません/);
  const extra = { ...raw, extra: true, emojis: raw.emojis.map(row => ({ ...row, extra: 'ignored' })) };
  assert.deepEqual(parseDesign(JSON.stringify(extra), work), raw);
});

test('シリーズ貼り付けはJSONと欄名付き複数行テキストに対応', () => {
  assert.deepEqual(parseSeriesPaste('シリーズ名：名前\n**絵柄：** 一行目\n二行目'), { name: '名前', style: '一行目\n二行目' });
  assert.deepEqual(parseSeriesPaste('```json\n{"series":{"background":"透明"}}\n```'), { background: '透明' });
  assert.throws(() => parseSeriesPaste('項目の見出しがない'), /項目が見つかりません/);
});

test('当時のPhase 0で実際に生成したv1 ZIPを読む', async () => {
  const data = await readFile(new URL('./fixtures/phase-0-v1.zip', import.meta.url));
  const source = await inspectBackup(JSZip, new Blob([data]));
  assert.equal(source.work.schemaVersion, 1);
  assert.equal(source.work.name, 'Phase 0互換作品');
  assert.equal(source.work.designs.length, 8);
  assert.equal(source.series.protagonist, undefined);
  assert.equal(hasEmptyDesigns(source.work), true);
});
function hasEmptyDesigns(work) {
  return work.designs.every(item => item.phrase === '' && !item.complete);
}
