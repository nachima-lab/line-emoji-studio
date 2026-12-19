import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { createSeries, createWork } from '../site/js/model.mjs';
import { parseDesign, previewDesign, defaultImportSelection, applyDesign, appendDesignChange, designDocument, parseSeriesPaste } from '../site/js/design.mjs';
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
    const legacy = JSON.parse(text);
    assert.deepEqual(designDocument(updated.series, updated.work), {
      ...legacy, set: { ...legacy.set, protagonist: 'inherit', referenceMode: 'none', referenceRole: 'inherit' }
    });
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

test('新規企画の設定を反映し、再取込の保持選択と旧JSONに対応する', async () => {
  const { newSeriesDesign } = await import('../site/js/design.mjs');
  const legacy = JSON.parse(await input());
  const data = structuredClone(legacy);
  Object.assign(data.series, { protagonist: 'motif', referenceRole: 'style' });
  Object.assign(data.set, { protagonist: 'character', referenceMode: 'work', referenceRole: 'character' });
  const { series, work } = newSeriesDesign(JSON.stringify(data), 'sticker');
  assert.deepEqual(designDocument(series, work), data);
  assert.equal(series.settings.protagonist, undefined);
  assert.equal(series.schemaVersion, 1);
  const old = applyDesign(previewDesign(JSON.stringify(legacy), series, work), new Set());
  assert.equal(old.series, series);
  assert.equal(old.work, work);
  data.series.protagonist = 'text';
  data.set.referenceMode = 'series';
  data.set.protagonist = 'text';
  const next = applyDesign(previewDesign(JSON.stringify(data), series, work),
    new Set(['series:protagonist', 'set:protagonist']));
  assert.equal(next.series.protagonist, 'motif');
  assert.equal(next.work.protagonist, 'character');
  assert.equal(next.work.referenceMode, 'series');
  data.set.referenceRole = '自由文';
  assert.throws(() => previewDesign(JSON.stringify(data), series, work), /set\.referenceRole.*画風をそろえる/);
  const { exportBackup, duplicateBackup } = await import('../site/js/backup.mjs');
  const restored = duplicateBackup(await inspectBackup(JSZip, await exportBackup(JSZip, next.series, next.work, [])));
  assert.deepEqual(designDocument(restored.series[0], restored.works[0]), designDocument(next.series, next.work));
});

test('新規取込はシリーズ設定を継承し、旧JSONの共通設定への補完は明示選択でだけ反映する', async () => {
  const { newSeriesDesign } = await import('../site/js/design.mjs');
  const { effectiveReference } = await import('../site/js/model.mjs');
  const { imagePrompt } = await import('../site/js/production.mjs');
  const { consultationPrompt } = await import('../site/js/consultation.mjs');
  const { exportBackup, duplicateBackup } = await import('../site/js/backup.mjs');
  const json = JSON.parse(await input());
  Object.assign(json.series, { protagonist: 'motif', referenceRole: 'character' });
  json.set.referenceMode = 'series';
  const created = newSeriesDesign(JSON.stringify(json), 'sticker');
  assert.equal(created.work.referenceRole, 'inherit');
  assert.deepEqual(effectiveReference(created.series, created.work).referenceRole, { value: 'character', source: 'シリーズ共通' });
  assert.match(imagePrompt(created.series, created.work, ['001'], { cols: 1, rows: 1 }), /キャラクターの特徴を固定/);
  assert.match(consultationPrompt('design', created.series, created.work), /参照画像でそろえるもの — キャラクターの見た目をそろえる/);
  const legacy = { ...created.work, referenceRole: 'style', protagonist: 'text' };
  assert.equal(effectiveReference(created.series, legacy).referenceRole.value, 'style');
  assert.equal(effectiveReference(created.series, legacy).protagonist.value, 'text');
  assert.equal(effectiveReference({}, created.work).referenceRole.value, 'style');
  const restored = duplicateBackup(await inspectBackup(JSZip, await exportBackup(JSZip, created.series, created.work, [])));
  assert.equal(restored.works[0].referenceRole, 'inherit');

  delete json.series.protagonist;
  delete json.series.referenceRole;
  Object.assign(json.set, { protagonist: 'text', referenceRole: 'style' });
  const { series, work } = fixture();
  const plan = previewDesign(JSON.stringify(json), series, work, { offerShared: true });
  assert.deepEqual(plan.sharedCandidates.map(({ key }) => key), ['protagonist', 'referenceRole']);
  const individual = applyDesign(plan, new Set());
  assert.equal(individual.series.referenceRole, undefined);
  assert.equal(individual.work.referenceRole, 'style');
  assert.equal(applyDesign(plan, new Set(), new Set(['referenceRole'])).series.referenceRole, 'style');
  assert.deepEqual(previewDesign(JSON.stringify(json), individual.series, individual.work, { offerShared: true }).sharedCandidates, []);
  const previous = await inspectBackup(JSZip, new Blob([await readFile(new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url))]));
  assert.equal(effectiveReference(previous.series, previous.work).referenceRole.value, 'style');
});

test('シリーズ名を省略した設計と任意の文字区分は控えを往復し、従来の更新でも保持される', async () => {
  const { newSeriesDesign } = await import('../site/js/design.mjs');
  const { imagePrompt } = await import('../site/js/production.mjs');
  const { exportBackup, duplicateBackup } = await import('../site/js/backup.mjs');
  const data = JSON.parse(await input());
  delete data.series.name;
  data.emojis[0].textMode = 'manual';
  data.emojis[1].textMode = 'ai'; // The legacy text field for 002 declares no text.
  data.emojis[2].textMode = 'none';
  const { series, work } = newSeriesDesign(JSON.stringify(data), 'sticker');
  assert.equal(series.settings.name, '');
  assert.equal(work.designs[1].noText, false);
  assert.deepEqual(designDocument(series, work).emojis, data.emojis);
  assert.ok(!Object.hasOwn(designDocument(series, work).series, 'name'));
  const prompt = imagePrompt(series, work, ['001', '002', '003'], { cols: 3, rows: 1 });
  assert.match(prompt, /001 ★[\s\S]*文言 — 検証001\n[\s\S]*後から文字を入れる位置に十分な余白/);
  assert.match(prompt, /\n002\n[\s\S]*指定の文言を画像内に正確に描いて/);
  assert.match(prompt, /\n003\n[\s\S]*文字は描かず、表情や構図で表現/);
  const cloned = duplicateBackup(await inspectBackup(JSZip, await exportBackup(JSZip, series, work, [])));
  assert.deepEqual(designDocument(cloned.series[0], cloned.works[0]), designDocument(series, work));
  const legacy = applyDesign(previewDesign(await input(), series, work), new Set(['series:name']));
  assert.equal(legacy.work.designs[0].textMode, 'manual');
  assert.equal(legacy.work.designs[3].textMode, undefined);
  data.emojis[0].textMode = 'invalid';
  assert.throws(() => parseDesign(JSON.stringify(data), work), /001：textMode/);
});

test('再取込は選択番号と共通設定だけを更新し、画像・文字入れ・公開情報を保持する', async () => {
  const data = JSON.parse(await input());
  const { series: baseSeries, work: empty } = fixture();
  const initial = applyDesign(previewDesign(JSON.stringify(data), baseSeries, empty), new Set());
  const series = { ...initial.series, imageIds: ['reference'] };
  const work = {
    ...initial.work, imageIds: ['artwork'], publication: { titles: { ja: '正式タイトル' } },
    designs: initial.work.designs.map((item, i) => i ? item : {
      ...item, imageId: 'artwork', imageReview: 'ok',
      imageProduction: { settings: { textParts: [{ text: '保存済みの文字' }] }, fixMemo: '保存済みのメモ' }
    })
  };
  data.emojis = data.emojis.slice(0, 2);
  data.emojis[0].phrase = '反映する文言';
  data.emojis[0].textMode = 'manual';
  data.emojis[1].phrase = '保持する文言';
  data.series.style = '反映する画風';
  data.series.rules = '保持する共通ルール';
  data.series.name = '別のシリーズ名';
  data.set.name = '別の作品名';
  data.emojis.push(designDocument(series, work, new Set(['003'])).emojis[0]);
  const plan = previewDesign(JSON.stringify(data), series, work);
  const { keeps, selectedNumbers } = defaultImportSelection(plan, true);
  assert.deepEqual([...keeps], ['series:name', 'set:name']);
  assert.deepEqual([...selectedNumbers], ['001', '002']);
  const defaults = applyDesign(plan, keeps, new Set(), selectedNumbers);
  assert.equal(defaults.series.settings.name, series.settings.name);
  assert.equal(defaults.work.name, work.name);
  assert.equal(defaults.series.settings.rules, data.series.rules);
  assert.equal(defaults.work.designs[1].phrase, data.emojis[1].phrase);
  assert.equal(defaults.work.designs[2], work.designs[2]);
  keeps.add('series:rules');
  selectedNumbers.delete('002');
  const { series: updatedSeries, work: updated } = applyDesign(plan, keeps, new Set(), selectedNumbers);
  assert.equal(updatedSeries.settings.style, '反映する画風');
  assert.equal(updatedSeries.settings.rules, series.settings.rules);
  assert.equal(updatedSeries.imageIds, series.imageIds);
  assert.equal(updated.designs[0].phrase, '反映する文言');
  assert.equal(updated.designs[0].textMode, 'manual');
  assert.equal(updated.designs[0].imageProduction, work.designs[0].imageProduction);
  assert.equal(updated.designs[0].imageId, 'artwork');
  assert.equal(updated.designs[0].imageReview, 'ok');
  assert.equal(updated.designs[1], work.designs[1]);
  assert.equal(updated.publication, work.publication);
  data.set.count = 16;
  assert.throws(() => previewDesign(JSON.stringify(data), series, work), /現在の作品は 8 個、JSONは 16 個/);
});

test('文字入れのおすすめは作品単位で取り込み、旧JSONで保持、差分だけの再取込にも対応', async () => {
  const { series, work } = fixture();
  const data = JSON.parse(await input());
  const original = JSON.stringify(data);
  const suggestion = { font: 'Kiwi Maru', textColors: [{ name: '墨色', hex: '#333333' }],
    outlineColors: [{ name: '白', hex: '#FFFFFF' }] };
  data.set.textRecommendations = suggestion;
  const first = applyDesign(previewDesign(JSON.stringify(data), series, work), new Set());
  assert.deepEqual(first.work.textRecommendations, suggestion);
  assert.deepEqual(designDocument(first.series, first.work).set.textRecommendations, suggestion);
  const update = text => {
    const plan = previewDesign(text, first.series, first.work);
    const { keeps, selectedNumbers } = defaultImportSelection(plan, true);
    assert.equal(selectedNumbers.size, 0);
    return applyDesign(plan, keeps, new Set(), selectedNumbers).work;
  };
  assert.equal(update(original), first.work);
  assert.equal(update(JSON.stringify(data)), first.work);
  suggestion.font = '不明';
  suggestion.textColors.push({ name: '不正', hex: 'red' });
  const next = update(JSON.stringify(data));
  assert.deepEqual(next.textRecommendations, { textColors: [suggestion.textColors[0]], outlineColors: suggestion.outlineColors });
  assert.deepEqual(next.designs, first.work.designs);
  assert.equal(work.textRecommendations, undefined);
});

test('新規・既存の設計相談に同梱19書体と色の形式を掲載', async () => {
  const { fonts } = await import('../site/js/text-fonts.mjs');
  const { consultationPrompt, newSeriesPrompt } = await import('../site/js/consultation.mjs');
  const { series, work } = fixture();
  assert.equal(fonts.length, 19);
  for (const prompt of [newSeriesPrompt(work.type), consultationPrompt('design', series, work)]) {
    for (const value of [...fonts.map(row => row.name), 'set.textRecommendations', 'textColors', 'outlineColors', '#RRGGBB']) {
      assert.ok(prompt.includes(value), value);
    }
  }
});

test('作品の書字方向・配置と縁なし候補を再取込しても文字入れ済みの設定を保持', async () => {
  const { series, work } = fixture();
  const data = JSON.parse(await input());
  const first = applyDesign(previewDesign(JSON.stringify(data), series, work), new Set());
  const settings = { textParts: [{ direction: 'horizontal', x: 20, y: 30, color: '#112233' }] };
  first.work.designs[0].imageProduction = { settings };
  data.set.textRecommendations = { direction: 'vertical', side: 'right', outlineColors: [{ name: '縁なし', hex: null }] };
  const plan = previewDesign(JSON.stringify(data), first.series, first.work);
  const { keeps, selectedNumbers } = defaultImportSelection(plan, true);
  assert.equal(selectedNumbers.size, 0);
  assert.ok(!keeps.has('set:textRecommendations'));
  const next = applyDesign(plan, keeps, new Set(), selectedNumbers);
  assert.equal(next.series, first.series);
  assert.equal(next.work.designs[0].imageProduction.settings, settings);
  assert.deepEqual(designDocument(next.series, next.work).set.textRecommendations,
    { textColors: [], ...data.set.textRecommendations });
});

test('部分取込は指定フィールドだけを反映し、画像と確認状態を維持する', () => {
  const { series, work } = fixture();
  const item = work.designs[0];
  Object.assign(item, { imageId: 'registered', imageReview: 'ok', phrase: '旧文言',
    imageProduction: { fixMemo: '保持', settings: { textParts: [{ text: '既存文字' }] } } });
  work.textRecommendations = { font: 'Kiwi Maru', textColors: [{ name: '黒', hex: '#000000' }], outlineColors: [] };
  const partial = { series: { style: '水彩' }, set: { textRecommendations: { direction: 'vertical' } },
    emojis: [{ number: '001', phrase: '新文言', text: '文字なし' }] };
  const plan = previewDesign(JSON.stringify(partial), series, work, { allowPartial: true });
  const saved = applyDesign(plan, defaultImportSelection(plan, true).keeps);
  assert.equal(plan.partial, true);
  assert.deepEqual(saved.series.settings, { ...series.settings, style: '水彩' });
  assert.equal(saved.work.name, work.name);
  assert.deepEqual(saved.work.textRecommendations, { ...work.textRecommendations, direction: 'vertical' });
  const { history, ...fields } = saved.work.designs[0];
  const { history: oldHistory, ...original } = item;
  assert.deepEqual(fields, { ...original, phrase: '新文言', text: '文字なし' });
  assert.equal(saved.work.designs[1], work.designs[1]);
  const rootPlan = previewDesign('{"textRecommendations":{"side":"right"}}', saved.series, saved.work, { allowPartial: true });
  assert.equal(applyDesign(rootPlan, new Set()).work.textRecommendations.side, 'right');
});

test('部分取込では未知・保護項目、番号の不一致、誤った候補を拒否する', async () => {
  const { series, work } = fixture();
  const preview = data => previewDesign(JSON.stringify(data), series, work, { allowPartial: true });
  for (const [data, error] of [
    [{ set: { publication: {} } }, /取り込めません/],
    [{ emojis: [{ number: '001', imageReview: 'ok' }] }, /取り込めません/],
    [{ emojis: [{ number: '999', phrase: '文言' }] }, /この作品にありません/],
    [{ textRecommendations: { textColors: [{ name: '赤', hex: 'red' }] } }, /#RRGGBB/],
    [{ textRecommendations: { font: '不明' } }, /正式名/],
    [{ series: { style: 3 } }, /文字列/]
  ]) assert.throws(() => preview(data), error);
  const full = JSON.parse(await input());
  full.set.count = 16;
  assert.throws(() => preview(full), /個数が一致しません/);
});

test('作品の背景色は全体・部分JSONで設定でき、省略時は保持される', async () => {
  const { series, work } = fixture();
  const document = JSON.parse(await input());
  document.set.backgroundColor = { name: '緑', hex: '#00ff00' };
  const full = applyDesign(previewDesign(JSON.stringify(document), series, work), new Set());
  assert.deepEqual(full.work.backgroundColor, { name: '緑', hex: '#00FF00' });
  const change = data => applyDesign(previewDesign(JSON.stringify(data), full.series, full.work, { allowPartial: true }), new Set());
  const partial = change({ set: { backgroundColor: { name: '青', hex: '#0000FF' } } });
  assert.equal(partial.work.backgroundColor.hex, '#0000FF');
  assert.deepEqual(partial.work.designs, full.work.designs);
  assert.deepEqual(designDocument(partial.series, partial.work).set.backgroundColor, partial.work.backgroundColor);
  assert.equal(change({ emojis: [{ number: '001', phrase: '更新' }] }).work.backgroundColor, full.work.backgroundColor);
  assert.throws(() => change({ set: { backgroundColor: { name: '青', hex: 'blue' } } }), /#RRGGBB/);
});

test('透過方式は全体・部分JSONで指定でき、旧背景色の既定と生成指示を保つ', async () => {
  const { imagePrompt, renderSettings } = await import('../site/js/production.mjs');
  const { series, work } = fixture();
  const data = JSON.parse(await input());
  data.set.transparencyMode = 'edge-white';
  const full = applyDesign(previewDesign(JSON.stringify(data), series, work), new Set());
  assert.equal(designDocument(full.series, full.work).set.transparencyMode, 'edge-white');
  const update = set => applyDesign(previewDesign(JSON.stringify({ set }), full.series, full.work, { allowPartial: true }), new Set()).work;
  assert.deepEqual(renderSettings(full.work, {}), { transparencyMode: 'edge-white' });
  assert.match(imagePrompt(series, full.work, ['001'], { cols: 1, rows: 1 }), /背景は白で全面を均一に塗ってください/);
  assert.deepEqual(renderSettings(update({ transparencyMode: 'legacy' }), {}), {});
  const backgroundColor = { name: 'マゼンタ', hex: '#FF00FF' };
  assert.deepEqual(renderSettings({ ...work, backgroundColor }, {}), { backgroundColor: '#FF00FF' });
  assert.deepEqual(renderSettings(update({ transparencyMode: 'color-key', backgroundColor }), {}), { backgroundColor: '#FF00FF' });
  assert.throws(() => update({ transparencyMode: 'color-key' }), /背景色方式には/);
  assert.throws(() => update({ transparencyMode: 'unknown' }), /透過方式/);
});
