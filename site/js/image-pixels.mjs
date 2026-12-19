// Core pixel operations run in a Worker. Coordinates refer to source pixels.
export const maxBackgroundFringeStrength = 200;
function matchesBackground(hex, threshold) {
  if (!hex) return (data, p) => Math.min(data[p], data[p + 1], data[p + 2]) >= threshold;
  const [r, g, b] = [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16));
  const tolerance = Math.max(20, 255 - threshold);
  return (data, p) => !(data[p] === 255 && data[p + 1] === 255 && data[p + 2] === 255)
    && Math.max(Math.abs(data[p] - r), Math.abs(data[p + 1] - g), Math.abs(data[p + 2] - b)) <= tolerance;
}

// A white edge composited over the key color lies between the key and white.
// Follow that ramp only from cleared background so disconnected pink artwork is preserved.
function removeKeyFringe(data, width, height, hex, threshold) {
  const matches = matchesBackground(hex, threshold);
  const key = [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16));
  const towardWhite = key.map(channel => 255 - channel);
  const lengthSquared = towardWhite.reduce((sum, channel) => sum + channel * channel, 0);
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(visited.length);
  let tail = 0;
  for (let i = 0; i < visited.length; i++) {
    const p = i * 4;
    if (data[p + 3] === 0 || matches(data, p)) {
      data[p + 3] = 0;
      visited[i] = 1;
      queue[tail++] = i;
    }
  }
  function visit(i) {
    if (visited[i] || !lengthSquared) return;
    visited[i] = 1;
    const p = i * 4;
    let opacity = 0;
    for (let channel = 0; channel < 3; channel++) {
      opacity += (data[p + channel] - key[channel]) * towardWhite[channel];
    }
    opacity /= lengthSquared;
    // Pure white is the solid endpoint of the ramp.
    if (opacity <= 0 || opacity >= 1) return;
    for (let channel = 0; channel < 3; channel++) {
      if (Math.abs(data[p + channel] - key[channel] - opacity * towardWhite[channel]) > 12) return;
    }
    if (opacity < .16) data[p + 3] = 0;
    else {
      // The recovered foreground of this ramp is white, with no key-color tint.
      data[p] = data[p + 1] = data[p + 2] = 255;
      data[p + 3] = Math.round(data[p + 3] * opacity);
    }
    queue[tail++] = i;
  }
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    if (i % width) visit(i - 1);
    if (i % width < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < visited.length - width) visit(i + width);
  }
}

// Recover a foreground color from a nearby inward sample. A candidate must
// explain the edge pixel as a mixture of that sample and the key color.
// Read from a fixed snapshot so the correction cannot propagate inward.
// Only white-edge mode recovers coverage from the white composite.
function unmixDarkFringe(data, width, height, hex, strength, recoverAlpha = false) {
  const source = new Uint8ClampedArray(data);
  const key = [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16));
  const amount = Math.min(100, strength) / 100;
  const extra = Math.max(0, Math.min(1, (strength - 100) / (maxBackgroundFringeStrength - 100)));
  const tolerance = 4 + 14 * amount + 30 * extra;
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    if (!source[p + 3] || (source[p] === 255 && source[p + 1] === 255 && source[p + 2] === 255)) continue;
    let best;
    let bestError = tolerance;
    let bestOpacity = 1;
    for (const [dx, dy] of directions) {
      const ox = x - dx, oy = y - dy;
      if (ox < 0 || ox >= width || oy < 0 || oy >= height) continue;
      const outside = (oy * width + ox) * 4;
      if (source[outside + 3] !== 0) continue;
      for (let distance = 1; distance <= 3; distance++) {
        const sx = x + dx * distance, sy = y + dy * distance;
        if (sx < 0 || sx >= width || sy < 0 || sy >= height) break;
        const inside = (sy * width + sx) * 4;
        if (source[inside + 3] < 240) break;
        let dot = 0, length = 0;
        for (let c = 0; c < 3; c++) {
          const vector = source[inside + c] - key[c];
          dot += (source[p + c] - key[c]) * vector;
          length += vector * vector;
        }
        // In white-edge mode use a genuinely dark inward sample, not a highlight.
        if (recoverAlpha && length < 90 * 90) continue;
        const opacity = dot / length;
        if (!(opacity > 0 && opacity < .98)) continue;
        let error = 0;
        for (let c = 0; c < 3; c++) {
          const mixed = key[c] + opacity * (source[inside + c] - key[c]);
          error = Math.max(error, Math.abs(source[p + c] - mixed));
        }
        if (error < bestError) {
          bestError = error;
          best = inside;
          bestOpacity = opacity;
        }
      }
    }
    if (best === undefined) continue;
    for (let c = 0; c < 3; c++) data[p + c] += (source[best + c] - source[p + c]) * amount;
    if (recoverAlpha) data[p + 3] = source[p + 3] * bestOpacity;
  }
}

export function foreground(data, width, height, { transparent = true, threshold = 242, backgroundColor, backgroundFringeStrength = 0, transparencyMode } = {}) {
  if (backgroundColor) {
    if (transparent) {
      removeKeyFringe(data, width, height, backgroundColor, threshold);
      if (backgroundFringeStrength > 0) unmixDarkFringe(data, width, height, backgroundColor, backgroundFringeStrength);
    }
    return alphaBounds(data, width, height, 16);
  }
  if (transparent) {
    const edgeWhite = transparencyMode === 'edge-white';
    // Keep even light antialiasing outside the flood; it is recovered afterward.
    const floodThreshold = edgeWhite ? Math.max(250, threshold) : threshold;
    const visited = new Uint8Array(width * height);
    const queue = new Int32Array(visited.length);
    let head = 0;
    let tail = 0;
    function visit(index) {
      if (visited[index]) return;
      visited[index] = 1;
      const p = index * 4;
      if (data[p + 3] === 0 || Math.min(data[p], data[p + 1], data[p + 2]) >= floodThreshold) {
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
    if (edgeWhite) unmixDarkFringe(data, width, height, '#FFFFFF', 100, true);
  }
  return alphaBounds(data, width, height, 16, transparent ? 256 : threshold);
}

export function alphaBounds(data, width, height, minimum = 128, threshold = 256, region = { x: 0, y: 0, w: width, h: height }) {
  let left = width, right = -1, top = height, bottom = -1, count = 0;
  for (let y = region.y; y < region.y + region.h; y++) for (let x = region.x; x < region.x + region.w; x++) {
    const i = (y * width + x) * 4;
    if (data[i + 3] < minimum || Math.min(data[i], data[i + 1], data[i + 2]) >= threshold) continue;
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
  const fit = source.fullFrame ? Math.min(width / source.fullFrame.w, height / source.fullFrame.h) : Math.min(innerW / source.w, innerH / source.h);
  const visible = source.visible ?? { x: 0, y: 0, w: source.w, h: source.h };
  const factor = !stamp ? settings.scale : source.fullFrame
    ? Math.min(settings.scale, innerW / (visible.w * fit), innerH / (visible.h * fit))
    : Math.min(1, .86 * settings.scale);
  const scale = fit * factor;
  const w = source.w * scale, h = source.h * scale;
  let x = (width - w) / 2 + settings.x * fit;
  let y = (height - h) / 2 + settings.y * fit;
  const strong = source.strong ?? visible;
  const renderInset = settings.edgePlacement || settings.artworkPlacement ? 0 : margin;
  const travel = placementLimits(width, height, scale, strong);
  if (stamp && !settings.artworkPlacement) {
    const limits = settings.edgePlacement ? travel : placementLimits(width, height, scale, visible, margin);
    x = Math.min(limits.right, Math.max(limits.left, x));
    y = Math.min(limits.bottom, Math.max(limits.top, y));
  }
  return { width, height, margin, renderInset, x, y, w, h, scale, fit, travel,
    visible: { x: x + strong.x * scale, y: y + strong.y * scale, w: strong.w * scale, h: strong.h * scale } };
}

export function placementLimits(width, height, scale, box, inset = 0) {
  return { left: inset - box.x * scale, top: inset - box.y * scale,
    right: width - inset - (box.x + box.w) * scale, bottom: height - inset - (box.y + box.h) * scale };
}

export function moveCropEdge(crop, edge, delta, width, height) {
  let { x, y } = crop;
  let right = x + crop.w, bottom = y + crop.h;
  if (edge === 'left') x = Math.max(0, Math.min(right - 1, x + delta));
  if (edge === 'right') right = Math.max(x + 1, Math.min(width, right + delta));
  if (edge === 'top') y = Math.max(0, Math.min(bottom - 1, y + delta));
  if (edge === 'bottom') bottom = Math.max(y + 1, Math.min(height, bottom + delta));
  return { x, y, w: right - x, h: bottom - y };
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

// A usable gutter spans the full opposite axis. Search near each expected boundary;
// a busy boundary with no such gutter stays at the equal-grid cut.
export function sheetCrops(data, width, height, cols, rows, sourceWidth = width, sourceHeight = height, threshold = 242, backgroundColor) {
  const matches = matchesBackground(backgroundColor, threshold);
  const occupiedX = new Uint8Array(width), occupiedY = new Uint8Array(height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = 4 * (y * width + x);
    if (data[p + 3] < 16 || matches(data, p)) continue;
    occupiedX[x] = occupiedY[y] = 1;
  }
  function cuts(occupied, count, sourceLength) {
    const step = occupied.length / count;
    const positions = [0];
    for (let i = 1; i < count; i++) {
      const ideal = Math.floor(i * step);
      const radius = Math.floor(step * .4);
      let best = ideal, distance = Infinity;
      if (occupied[ideal] || occupied[ideal - 1]) {
        for (let k = Math.max(1, ideal - radius); k <= Math.min(occupied.length - 1, ideal + radius);) {
          if (occupied[k]) { k++; continue; }
          const start = k;
          while (k < occupied.length && !occupied[k]) k++;
          if (k - start < 2) continue;
          const middle = Math.floor((start + k) / 2);
          if (Math.abs(middle - ideal) < distance && Math.abs(middle - ideal) <= radius) {
            best = middle;
            distance = Math.abs(middle - ideal);
          }
        }
      }
      positions.push(distance === Infinity ? Math.floor(sourceLength * i / count) : Math.round(best * sourceLength / occupied.length));
    }
    return [...positions, sourceLength];
  }
  const xs = cuts(occupiedX, cols, sourceWidth), ys = cuts(occupiedY, rows, sourceHeight);
  return ys.slice(0, -1).flatMap((y, row) => xs.slice(0, -1).map((x, col) =>
    ({ x, y, w: xs[col + 1] - x, h: ys[row + 1] - y })));
}

// Strokes use coordinates in the original image, so resizing the workspace or
// revisiting the crop won't shift the erasure. White in the mask restores pixels.
export function drawStroke(context, stroke, crop, width, height) {
  const [first, ...rest] = stroke.points;
  if (!first) return;
  context.save();
  context.scale(width / crop.w, height / crop.h);
  context.translate(-crop.x, -crop.y);
  context.strokeStyle = context.fillStyle = stroke.mode === 'restore' ? '#fff' : '#000';
  context.lineCap = context.lineJoin = 'round';
  context.lineWidth = stroke.size;
  context.beginPath();
  if (!rest.some(point => point.x !== first.x || point.y !== first.y)) {
    context.arc(first.x, first.y, stroke.size / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    context.moveTo(first.x, first.y);
    for (const point of rest) context.lineTo(point.x, point.y);
    context.stroke();
  }
  context.restore();
}

export function maskPixels(pixels, mask) {
  for (let i = 0; i < pixels.length; i += 4) pixels[i + 3] = Math.round(pixels[i + 3] * mask[i] / 255);
}

export function applyStrokes(pixels, context, strokes, crop, width, height) {
  let layer;
  for (const stroke of strokes) {
    const next = stroke.layer ?? 0;
    if (next !== layer) {
      if (layer !== undefined) maskPixels(pixels, context.getImageData(0, 0, width, height).data);
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      layer = next;
    }
    drawStroke(context, stroke, crop, width, height);
  }
  if (layer !== undefined) maskPixels(pixels, context.getImageData(0, 0, width, height).data);
}

export function cropBoundarySides(data, width, height, { threshold, transparent, backgroundColor }) {
  function touches(start, step, length) {
    const needed = Math.max(3, Math.ceil(length * .012));
    let run = 0;
    for (let i = 0; i < length; i++) {
      const p = 4 * (start + step * i);
      const low = Math.min(data[p], data[p + 1], data[p + 2]);
      const high = Math.max(data[p], data[p + 1], data[p + 2]);
      const paleNeutral = low >= 225 && high - low <= 16;
      if (data[p + 3] >= 128 && (backgroundColor || (!paleNeutral && (transparent || low < threshold)))) {
        if (++run >= needed) return true;
      } else run = 0;
    }
    return false;
  }
  return [[0, 1, width, '上'], [width - 1, width, height, '右'],
    [(height - 1) * width, 1, width, '下'], [0, width, height, '左']]
    .filter(([start, step, length]) => touches(start, step, length)).map(([, , , side]) => side);
}

export function suggestedWhiteThreshold(data, width, height) {
  const histogram = new Uint32Array(256);
  let total = 0, likelyBackground = 0;
  function sample(index) {
    const p = index * 4;
    total++;
    const low = Math.min(data[p], data[p + 1], data[p + 2]);
    const high = Math.max(data[p], data[p + 1], data[p + 2]);
    if (data[p + 3] >= 240 && low >= 200 && high - low <= 16) {
      histogram[low]++;
      likelyBackground++;
    }
  }
  for (let x = 0; x < width; x++) { sample(x); sample((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { sample(y * width); sample(y * width + width - 1); }
  if (likelyBackground < total * .8) return null;
  let observed = 0;
  for (let value = 200; value < histogram.length; value++) {
    observed += histogram[value];
    if (observed >= likelyBackground * .05) return value;
  }
  return null;
}
