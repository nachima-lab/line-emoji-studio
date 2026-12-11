import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { createTextPart, presetStyle, recentTextStyle } from '../site/js/text-model.mjs';
import { layoutText } from '../site/js/text-render.mjs';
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
  work.designs[0].imageProduction.settings.textParts[0].outline = { ...part.outline, width: -1 };
  await assert.rejects(exportBackup(JSZip, series, work, images), /文字パーツ/);
});
