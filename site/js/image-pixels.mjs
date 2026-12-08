// Core pixel operations run in a Worker. Coordinates refer to source pixels.
export function foreground(data, width, height, { transparent = true, threshold = 242 } = {}) {
  if (transparent) {
    const visited = new Uint8Array(width * height);
    const queue = new Int32Array(visited.length);
    let head = 0;
    let tail = 0;
    function visit(index) {
      if (visited[index]) return;
      visited[index] = 1;
      const p = index * 4;
      if (data[p + 3] === 0 || Math.min(data[p], data[p + 1], data[p + 2]) >= threshold) {
        data[p + 3] = 0;
        queue[tail++] = index;
      }
    }
    for (let x = 0; x < width; x++) { visit(x); visit((height - 1) * width + x); }
    for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1); }
    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      if (x) visit(index - 1);
      if (x < width - 1) visit(index + 1);
      if (index >= width) visit(index - width);
      if (index < visited.length - width) visit(index + width);
    }
  }
  let left = width, right = -1, top = height, bottom = -1, count = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if (data[i + 3] < 16 || (!transparent && Math.min(data[i], data[i + 1], data[i + 2]) >= threshold)) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    count++;
  }
  return count ? { x: left, y: top, w: right - left + 1, h: bottom - top + 1, count } : null;
}

export function cropWithin(crop, width, height) {
  if (!crop) return { x: 0, y: 0, w: width, h: height };
  const x = Math.max(0, Math.min(width - 1, Math.round(crop.x)));
  const y = Math.max(0, Math.min(height - 1, Math.round(crop.y)));
  return { x, y, w: Math.max(1, Math.min(width - x, Math.round(crop.w))),
    h: Math.max(1, Math.min(height - y, Math.round(crop.h))) };
}

export function sheetCell(width, height, cols, rows, index) {
  const x = index % cols;
  const y = Math.floor(index / cols);
  const left = Math.floor(width * x / cols), top = Math.floor(height * y / rows);
  return { x: left, y: top, w: Math.floor(width * (x + 1) / cols) - left,
    h: Math.floor(height * (y + 1) / rows) - top };
}

export function placement(type, source, settings) {
  const stamp = type === 'sticker';
  const width = stamp ? 370 : 180, height = stamp ? 320 : 180, margin = stamp ? 10 : 0;
  const innerW = width - 2 * margin, innerH = height - 2 * margin;
  const fit = Math.min(innerW / source.w, innerH / source.h);
  const factor = stamp ? Math.min(1, .86 * settings.scale) : settings.scale;
  const scale = fit * factor;
  const w = source.w * scale, h = source.h * scale;
  let x = (width - w) / 2 + settings.x * fit;
  let y = (height - h) / 2 + settings.y * fit;
  if (stamp) {
    x = Math.min(width - margin - w, Math.max(margin, x));
    y = Math.min(height - margin - h, Math.max(margin, y));
  }
  return { width, height, margin, x, y, w, h, scale };
}

export function scanOutput(data, width, height) {
  let visible = 0, transparent = 0, edge = false;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const a = data[(y * width + x) * 4 + 3];
    if (a < 255) transparent++;
    if (a < 16) continue;
    visible++;
    if (!x || !y || x === width - 1 || y === height - 1) edge = true;
  }
  return { visible, transparent, edge };
}
