const table = Uint32Array.from({ length: 256 }, (_, i) => {
  let crc = i;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc;
});
const u32 = value => Uint8Array.of(value >>> 24, value >>> 16, value >>> 8, value);
function chunk(name, bytes = new Uint8Array()) {
  const label = new TextEncoder().encode(name);
  let crc = 0xffffffff;
  for (const part of [label, bytes]) for (const byte of part) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255];
  return [u32(bytes.length), label, bytes, u32(crc ^ 0xffffffff)];
}

function uncompressedZlib(bytes) {
  const parts = [Uint8Array.of(0x78, 0x01)];
  let a = 1, b = 0;
  for (let start = 0; start < bytes.length; start += 65535) {
    const end = Math.min(bytes.length, start + 65535);
    const n = end - start;
    parts.push(Uint8Array.of(end === bytes.length ? 1 : 0, n, n >>> 8, ~n, ~n >>> 8), bytes.subarray(start, end));
  }
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  parts.push(u32((b << 16) | a));
  return parts;
}

export async function encodePNG(data, width, height) {
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const compressed = typeof CompressionStream === 'function'
    ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
    : new Uint8Array(await new Blob(uncompressedZlib(raw)).arrayBuffer());
  const header = Uint8Array.of(...u32(width), ...u32(height), 8, 6, 0, 0, 0);
  const density = Uint8Array.of(...u32(3780), ...u32(3780), 1);
  return new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    ...chunk('IHDR', header), ...chunk('sRGB', Uint8Array.of(0)), ...chunk('pHYs', density),
    ...chunk('IDAT', compressed), ...chunk('IEND')], { type: 'image/png' });
}
