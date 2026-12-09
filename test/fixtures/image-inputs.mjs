// Synthetic PNGs for the browser tests and iPhone acceptance. No external assets.
import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function pngChunk(name, data) {
  const label = Buffer.from(name);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  let crc = 0xffffffff;
  for (const bytes of [label, data]) for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? ((crc >>> 1) ^ 0xedb88320) : crc >>> 1;
  }
  const check = Buffer.alloc(4);
  check.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, label, data, check]);
}

export function testPng({ cols = 1, rows = 1, blank = -1, width = 96 * cols, height = 96 * rows, large = false } = {}) {
  const channels = large ? 3 : 4;
  const stride = width * channels + 1;
  const raster = Buffer.alloc(stride * height);
  const cellW = width / cols, cellH = height / rows;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const cell = Math.floor(y / cellH) * cols + Math.floor(x / cellW);
    const pixel = y * stride + 1 + x * channels;
    if (cell === blank) continue;
    const u = x % cellW / cellW, v = y % cellH / cellH;
    const colored = u > .16 && u < .84 && v > .16 && v < .84;
    const hole = u > .42 && u < .58 && v > .42 && v < .58;
    raster[pixel] = colored && !hole ? 45 + cell * 20 : 255;
    raster[pixel + 1] = colored && !hole ? 115 : 255;
    raster[pixel + 2] = colored && !hole ? 168 : 255;
    if (channels === 4) raster[pixel + 3] = 255;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 3 ? 2 : 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raster, { level: large ? 0 : 6 })), pngChunk('IEND', Buffer.alloc(0))]);
}

// Two illustrations per row. The true gutter is around x=126 rather than x=100.
export function shiftedSheet({ touches = false } = {}) {
  const width = 200, height = 120;
  const stride = width * 4 + 1;
  const raster = Buffer.alloc(stride * height, 255);
  for (let y = 0; y < height; y++) {
    raster[y * stride] = 0;
    for (let x = 0; x < width; x++) {
      const colored = y > (touches ? -1 : 12) && y < 102 && ((x >= 10 && x <= 115) || (x >= 137 && x <= 192));
      if (colored) raster.fill(45, y * stride + 1 + x * 4, y * stride + 4 + x * 4);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raster)), pngChunk('IEND', Buffer.alloc(0))]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const directory = process.argv[2] || '/tmp/studio-phase2-fixtures';
  await mkdir(directory, { recursive: true });
  for (const [name, image] of Object.entries({
    'sheet-shifted-2x1.png': shiftedSheet(),
    'sheet-shifted-touching-2x1.png': shiftedSheet({ touches: true }),
    'sheet-4x2.png': testPng({ cols: 4, rows: 2 }),
    'sheet-transparent-cell-8.png': testPng({ cols: 4, rows: 2, blank: 7 }),
    '001.png': testPng(),
    'manual-assignment.png': testPng({ width: 144, height: 96 }),
    'large-2400.png': testPng({ width: 2400, height: 2400, large: true }),
    'bad-image.png': Buffer.from('This is intentionally not a PNG.')
  })) await writeFile(resolve(directory, name), image);
}
