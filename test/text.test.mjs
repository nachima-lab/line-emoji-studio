import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { hitTextBox, constrainTextPosition } from '../site/js/text-geometry.mjs';
import { createTextPart, presetStyle, recentTextStyle, rememberTextColor } from '../site/js/text-model.mjs';
import { drawTextParts, layoutText } from '../site/js/text-render.mjs';
import { fonts } from '../site/js/text-fonts.mjs';
import { duplicateBackup, exportBackup, inspectBackup } from '../site/js/backup.mjs';

test('horizontal layouts account for glyph advance, spacing, line height and alignment', () => {
  const part = { ...createTextPart(undefined, 'AB\nA'), size: 20, lineHeight: 1.5, letterSpacing: 2, align: 'right' };
  const { width, height, glyphs } = layoutText(part, char => char === 'A' ? 10 : 8);
  assert.equal(width, 20);
  assert.equal(height, 50);
  assert.deepEqual(glyphs.map(({x,y}) => [x,y]), [[5,10],[16,10],[15,40]]);
});

test('vertical columns go right to left, rotating and offsetting the requested glyphs', () => {
  const part = { ...createTextPart(undefined, 'ー「A\n、ゃ'), direction: 'vertical', size: 20, lineHeight: 1.5, letterSpacing: 2 };
  const { width, height, glyphs } = layoutText(part, () => 9);
  assert.equal(width, 50);
  assert.equal(height, 53);
  assert.deepEqual(glyphs.slice(0, 3).map(glyph => glyph.angle), Array(3).fill(Math.PI / 2));
  assert.equal(glyphs[0].x, 40);
  assert.equal(glyphs[2].y, 48.5);
  assert.ok(glyphs[3].x < glyphs[0].x && glyphs[3].y < glyphs[0].y);
});

test('all catalog weights have local WOFF2 assets', async () => {
  assert.equal(fonts.length, 19);
  assert.equal(fonts.flatMap(font => font.weights).length, 23);
  for (const font of fonts) for (const file of Object.values(font.files)) {
    const bytes = await readFile(new URL('../site/fonts/' + file, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString(), 'wOF2', file);
  }
});

test('version 1 backups accept old data, round trip text data and reject invalid additions', async () => {
  const fixture = new Blob([await readFile(new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url))]);
  const { series, work, images } = await inspectBackup(JSZip, fixture);
  const part = createTextPart(undefined, 'ありがとう\nございます');
  assert.equal(series.textPresets, undefined);
  assert.equal(work.designs[0].imageProduction.settings.textParts, undefined);
  const preset = { ...presetStyle(part), id: crypto.randomUUID(), name: '定番' };
  series.textPresets = [preset];
  work.lastTextStyle = recentTextStyle(part);
  work.designs[0].imageProduction.settings.textParts = [{ ...part, presetId: preset.id }];
  const rebuilt = await inspectBackup(JSZip, await exportBackup(JSZip, series, work, images));
  const restored = duplicateBackup(rebuilt);
  assert.deepEqual(restored.series[0].textPresets, series.textPresets);
  assert.deepEqual(restored.works[0].lastTextStyle, work.lastTextStyle);
  assert.deepEqual(restored.works[0].designs[0].imageProduction.settings.textParts, work.designs[0].imageProduction.settings.textParts);
  assert.equal(restored.works[0].designs[0].imageProduction.settings.textParts[0].rotation, 0);
  series.recentTextColors = Array.from({ length: 9 }, (_, index) => '#00000' + index).reduce(rememberTextColor, []);
  assert.deepEqual(rememberTextColor(series.recentTextColors, '#000004'),
    ['#000004', '#000008', '#000007', '#000006', '#000005', '#000003', '#000002', '#000001']);
  work.designs[0].imageProduction.settings.textParts[0].rotation = -180;
  const rotated = await inspectBackup(JSZip, await exportBackup(JSZip, series, work, images));
  assert.deepEqual(rotated.series.recentTextColors, series.recentTextColors);
  assert.equal(rotated.work.designs[0].imageProduction.settings.textParts[0].rotation, -180);
  work.designs[0].imageProduction.settings.textParts[0].rotation = -181;
  await assert.rejects(exportBackup(JSZip, series, work, images), /文字パーツ/);
  work.designs[0].imageProduction.settings.textParts[0].rotation = 0;
  series.recentTextColors = ['#000000', '#000000'];
  await assert.rejects(exportBackup(JSZip, series, work, images), /最近使った文字色/);
  delete series.recentTextColors;
  work.designs[0].imageProduction.settings.textParts[0].outline = { ...part.outline, width: -1 };
  await assert.rejects(exportBackup(JSZip, series, work, images), /文字パーツ/);
});

test('vertical punctuation uses shorter advances and keeps fullwidth exclamation and question marks centered', () => {
  const part = { ...createTextPart(undefined, 'ちょっとまって、ほんと！？\nあ。い'), direction: 'vertical', size: 20, letterSpacing: 0 };
  const { glyphs } = layoutText(part, () => 10);
  const plain = glyphs.find(glyph => glyph.char === 'ち');
  const comma = glyphs.findIndex(glyph => glyph.char === '、');
  const stop = glyphs.findIndex(glyph => glyph.char === '。');
  for (const mark of glyphs.filter(glyph => ['！','？'].includes(glyph.char))) {
    assert.equal(mark.x, plain.x);
    assert.equal(mark.angle, 0);
  }
  assert.ok(glyphs[comma].x > plain.x);
  for (const index of [comma, stop]) assert.ok(glyphs[index + 1].y - glyphs[index - 1].y < 40);
});

test('rotated hit boxes and movement limits use submission coordinates', () => {
  const box = { x: 10, y: 20, width: 80, height: 20, rotation: 90 };
  assert.equal(hitTextBox(box, 50, 10), true);
  assert.equal(hitTextBox(box, 70, 30), false);
  assert.deepEqual(constrainTextPosition({ ...box, x: -100, y: 399 }, { width: 180, height: 180 }), { x: -39, y: 169 });
});

test('version 1 backups retain optional lettering layers, separate histories and custom font bytes', async () => {
  const fixture = new Blob([await readFile(new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url))]);
  const { series, work, images } = await inspectBackup(JSZip, fixture);
  series.recentTextColors = ['#FF0000'];
  series.recentOutlineColors = ['#0000FF'];
  const fontId = 'custom-' + crypto.randomUUID();
  const bytes = await readFile(new URL('../site/fonts/dela-400.woff2', import.meta.url));
  const font = { fontId, name: '追加書体', format: 'woff2', blob: new Blob([bytes]) };
  work.designs[0].imageProduction.settings.textParts = [{ ...createTextPart(), fontId, weight: 400, layer: 'back' }];
  const preset = { id: crypto.randomUUID(), name: '変更後', ...presetStyle(work.designs[0].imageProduction.settings.textParts[0]) };
  series.textPresets = [preset];
  const restored = duplicateBackup(await inspectBackup(JSZip, await exportBackup(JSZip, series, work, images, [font])));
  assert.deepEqual(Buffer.from(await restored.fonts[0].blob.arrayBuffer()), bytes);
  assert.equal(restored.fonts[0].seriesId, restored.series[0].id);
  assert.equal(restored.fonts[0].fontId, fontId);
  assert.deepEqual(restored.series[0].textPresets, [preset]);
  assert.deepEqual(restored.series[0].recentTextColors, ['#FF0000']);
  assert.deepEqual(restored.series[0].recentOutlineColors, ['#0000FF']);
  assert.equal(restored.works[0].designs[0].imageProduction.settings.textParts[0].layer, 'back');
});

test('vertical marks use fixed em placement, scale and consecutive-kana advances', () => {
  for (const size of [41, 60]) {
    const part = { ...createTextPart(undefined, 'び、びびって\nないし！'), direction: 'vertical',
      size, letterSpacing: -1, lineHeight: 1.1, align: 'left' };
    const measure = () => assert.fail('Japanese vertical glyphs do not require font metrics');
    const { glyphs } = layoutText(part, measure);
    const comma = glyphs[1];
    const small = glyphs.find(glyph => glyph.small);
    assert.ok(Math.abs(comma.x - size * 2.15) < 1e-9);
    assert.ok(Math.abs(comma.y - (size * 1.08 - 1)) < 1e-9);
    assert.equal(comma.scale, 1.2);
    assert.equal(comma.columnLeft, size * 1.1);
    assert.ok(Math.abs(small.x - size * 1.82) < 1e-9);
    assert.equal(small.scale, .8);
    assert.equal(glyphs.at(-1).x, size / 2);
    const repeat = layoutText({ ...part, text: 'ひぃぃ！' }, measure).glyphs;
    assert.ok(Math.abs(repeat[2].y - repeat[1].y - (size * .66 - 1)) < 1e-9);
  }
});

test('vertical kana preserves the outline and draws a fill-colored stroke before filling', () => {
  const part = { ...createTextPart(undefined, '、ぃ'), direction: 'vertical', size: 60,
    color: '#287748', outline: { enabled: true, width: 4, color: '#fff0c7' } };
  const calls = [];
  const ctx = {
    save() {}, restore() {}, translate() {}, beginPath() {}, rect() {}, clip() {},
    scale(x, y) { calls.push(['scale', x, y]); },
    strokeText(char) { calls.push(['stroke', char, this.strokeStyle, this.lineWidth]); },
    fillText(char) { calls.push(['fill', char]); },
    measureText() { assert.fail('vertical placement must not query metrics'); }
  };
  drawTextParts(ctx, [part]);
  assert.deepEqual(calls, [
    ['scale', 1.2, 1.2], ['stroke', '、', '#fff0c7', 8], ['fill', '、'],
    ['scale', .8, .8], ['stroke', 'ぃ', '#fff0c7', 10],
    ['stroke', 'ぃ', '#287748', 60 * .035 / .8], ['fill', 'ぃ']
  ]);
});
