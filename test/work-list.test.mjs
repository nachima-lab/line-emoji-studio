import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeries, createWork } from '../site/js/model.mjs';
import { worksByKind } from '../site/js/views.mjs';

test('種類別一覧はシリーズをまとめ、単発も作品名で検索できる', () => {
  const named = createSeries('sticker', { name: 'ねこ連作' });
  const single = createSeries('sticker', {}, { standalone: true });
  const emoji = createSeries('emoji', {}, { standalone: true });
  const series = [named, single, emoji];
  const first = createWork(named, { name: '春', count: 8 });
  const second = createWork(named, { name: '夏', count: 8 });
  const standalone = createWork(single, { name: '単発Ａ', count: 8 });
  const other = createWork(emoji, { name: '単発Ｂ', count: 24 });
  const works = [first, second, standalone, other];
  const before = structuredClone({ series, works });
  const filter = (query, type = 'sticker') => worksByKind(type, series, works, query);
  const all = filter('');
  assert.equal(all.groups.length, 1);
  assert.equal(all.groups[0].series, named);
  assert.deepEqual(new Set(all.groups[0].works), new Set([first, second]));
  assert.deepEqual(all.standalone, [standalone]);
  assert.deepEqual(filter('単発a').groups, []);
  assert.deepEqual(filter('単発a').standalone, [standalone]);
  assert.deepEqual(filter('夏').groups[0].works, [second]);
  assert.equal(filter('ねこ').groups[0].works.length, 2);
  assert.deepEqual(filter('', 'emoji').standalone, [other]);
  assert.deepEqual({ series, works }, before);
});
