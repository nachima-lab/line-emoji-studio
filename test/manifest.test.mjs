import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('the home screen icons use the supplied sizes and match the manifest', async () => {
  const site = new URL('../site/', import.meta.url);
  const index = await readFile(new URL('index.html', site), 'utf8');
  const manifest = JSON.parse(await readFile(new URL('manifest.webmanifest', site), 'utf8'));
  assert.equal(manifest.name, 'LINE制作室');
  assert.match(index, /rel="manifest" href="\.\/manifest\.webmanifest"/);
  assert.ok(index.includes('name="theme-color" content="' + manifest.theme_color + '"'));
  assert.ok(index.includes('rel="apple-touch-icon" sizes="180x180" href="./icons/apple-touch-icon.png"'));
  assert.ok(index.includes('sizes="32x32" href="./icons/favicon-32.png"'));
  assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
  for (const [size, path] of [[180, 'icons/apple-touch-icon.png'], [32, 'icons/favicon-32.png'],
    ...manifest.icons.map(icon => [parseInt(icon.sizes, 10), icon.src])]) {
    const bytes = await readFile(new URL(path, site));
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [size, size]);
  }
});
