import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustmentHistory } from '../site/js/adjustment-history.mjs';

test('goes back and forward by operation while keeping crop and eraser edits', () => {
  const history = adjustmentHistory();
  let settings = { x: 0, y: 0, scale: 1, crop: { x: 0 }, strokes: [] };
  const apply = patch => { settings = { ...settings, ...patch }; return true; };
  const edit = patch => {
    const before = settings;
    apply(patch);
    history.record(before, settings);
  };
  edit({ x: 14, y: 8 });
  edit({ textParts: [{ text: '見本' }] });
  edit({ scale: 1.2 });
  edit({ crop: { x: 6 }, strokes: [{ size: 10 }] });
  assert.equal(history.backCount, 3);
  for (let index = 0; index < 3; index++) assert.ok(history.step('back', apply));
  assert.deepEqual(settings, { x: 0, y: 0, scale: 1, crop: { x: 6 }, strokes: [{ size: 10 }], textParts: undefined });
  assert.equal(history.backCount, 0);
  assert.ok(history.step('forward', apply));
  assert.equal(settings.x, 14);
  assert.equal(history.forwardCount, 2);
  edit({ x: 18 });
  assert.equal(history.forwardCount, 0);
});

test('limits history to ten operations and retains an entry if saving fails', () => {
  const history = adjustmentHistory();
  for (let index = 0; index < 12; index++) history.record({ x: index }, { x: index + 1 });
  assert.equal(history.backCount, 10);
  assert.equal(history.step('back', () => false), false);
  assert.equal(history.backCount, 10);
  const patches = [];
  while (history.step('back', patch => { patches.push(patch); return true; })) {}
  assert.deepEqual(patches.at(-1), { x: 2 });
});
