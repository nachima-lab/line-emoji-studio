import { effectiveFont } from './custom-fonts.mjs';
import { boundsForTextBox } from './text-geometry.mjs';
import { drawLetteredImage, drawTextParts } from './text-render.mjs';
import { fetchTextFonts, installTextFonts, missingCustomFont } from './text-fonts.mjs';
import { alphaBounds, cropBoundarySides, suggestedWhiteThreshold, foreground, cropWithin, sheetCrops, applyStrokes, placement, scanOutput } from './image-pixels.mjs';
import { encodePNG } from './image-png.mjs';

function canvas(width, height) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
  const result = document.createElement('canvas');
  result.width = width;
  result.height = height;
  return result;
}

async function readImage(blob, nativeDecode = false) {
  if (!nativeDecode && typeof createImageBitmap === 'function') return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  const img = new Image();
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('原画をこのブラウザで読み込めませんでした。'));
      img.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function processImage({ blob, type, settings, layout, accessory, fromOutput, thumbnailSize, interactive, outputScale, keepLayout, nativeDecode, textFonts, customFonts }, progress = () => {}) {
  progress('画像を読み込んでいます…');
  const activeText = settings.textParts?.some(part => part.text);
  const fontWarnings = activeText ? await installTextFonts(textFonts ?? await fetchTextFonts(settings.textParts, customFonts)) : [];
  if (activeText) {
    if (missingCustomFont(settings.textParts, customFonts)) fontWarnings.push('削除済みの追加フォント（Noto Sans JPで代替）');
    settings = { ...settings, textParts: settings.textParts.map(part => effectiveFont(part, customFonts)) };
  }
  const image = await readImage(blob, nativeDecode);
  try {
    if (accessory && fromOutput) {
      const base = await renderCell(image, type, settings, undefined, false, 1, false, fontWarnings);
      const rendered = await readImage(base.png);
      try {
        return await renderCell(rendered, type, { scale: 1, x: 0, y: 0, transparent: false, threshold: 255 }, accessory);
      } finally { rendered.close?.(); }
    }
    if (!layout) return { ...await renderCell(image, type, settings, accessory, interactive, outputScale, keepLayout, fontWarnings, thumbnailSize), width: image.width, height: image.height };
    const { cols, rows } = layout;
    if (image.width < cols || image.height < rows) throw new Error('配置に対して画像が小さすぎます。');
    const ratio = Math.min(1, 1600 / Math.max(image.width, image.height));
    const sample = canvas(Math.max(cols, Math.round(image.width * ratio)), Math.max(rows, Math.round(image.height * ratio)));
    const context = sample.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, sample.width, sample.height);
    const crops = sheetCrops(context.getImageData(0, 0, sample.width, sample.height).data,
      sample.width, sample.height, cols, rows, image.width, image.height, settings.transparencyMode === 'edge-white' ? Math.max(250, settings.threshold) : settings.threshold,
      settings.backgroundColor);
    sample.width = sample.height = 1;
    const cells = [];
    for (let i = 0; i < cols * rows; i++) {
      progress('セル ' + (i + 1) + '/' + (cols * rows) + ' を確認しています…');
      const crop = crops[i];
      if (typeof document !== 'undefined') await new Promise(resolve => setTimeout(resolve, 0));
      cells.push({ crop, ...await renderCell(image, type, { ...settings, crop }) });
    }
    return { cells, width: image.width, height: image.height };
  } finally {
    image.close?.();
  }
}

async function renderCell(image, type, settings, accessory, interactive = false, outputScale = 1, keepLayout = false, fontWarnings = [], thumbnailSize) {
  const returned = settings.keepLayout || keepLayout;
  if (returned) {
    const [width, height] = type === 'sticker' ? [370, 320] : [180, 180];
    const factor = image.width / width;
    if (![1, 4].includes(factor) || image.height !== height * factor) {
      throw new Error('配置を維持するには、提出サイズか4倍で保存した画像を選んでください。');
    }
    settings = { ...settings, keepLayout: true, ...(keepLayout ? { transparent: false } : {}) };
  }
  const crop = cropWithin(settings.crop, image.width, image.height);
  // Cap working raster memory without changing the stored source crop coordinates.
  const sample = Math.min(1, 2400 / Math.max(crop.w, crop.h));
  const sw = Math.max(1, Math.round(crop.w * sample)), sh = Math.max(1, Math.round(crop.h * sample));
  const source = canvas(sw, sh);
  const context = source.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, sw, sh);
  const pixels = context.getImageData(0, 0, sw, sh);
  const suggestedThreshold = settings.backgroundColor || settings.transparencyMode === 'edge-white' ? null : suggestedWhiteThreshold(pixels.data, sw, sh);
  const originalScan = scanOutput(pixels.data, sw, sh);
  let bounds = foreground(pixels.data, sw, sh, settings);
  if (settings.strokes?.length) {
    const mask = canvas(sw, sh);
    applyStrokes(pixels.data, mask.getContext('2d', { willReadFrequently: true }), settings.strokes, crop, sw, sh);
    mask.width = mask.height = 1;
    bounds = foreground(pixels.data, sw, sh, { transparent: false, threshold: settings.transparent || settings.backgroundColor ? 256 : settings.threshold });
  }
  context.putImageData(pixels, 0, 0);
  const box = settings.transparent && bounds && !returned ? bounds : { x: 0, y: 0, w: sw, h: sh };
  const visible = !accessory && type === 'sticker' && (!settings.transparent || returned)
    ? foreground(pixels.data, sw, sh, { transparent: false, threshold: 256 }) : null;
  const strong = alphaBounds(pixels.data, sw, sh);
  const sourceSize = { w: box.w / sample, h: box.h / sample,
    ...(strong ? { strong: { x: (strong.x - box.x) / sample, y: (strong.y - box.y) / sample,
      w: strong.w / sample, h: strong.h / sample } } : {}),
    ...(returned ? { fullFrame: { w: image.width, h: image.height } } : {}),
    ...(visible ? { visible: { x: visible.x / sample, y: visible.y / sample, w: visible.w / sample, h: visible.h / sample } } : {}) };
  const frame = placement(type, sourceSize, settings);
  if (accessory) {
    const [width, height] = accessory;
    const scale = Math.min((width - 4) / box.w, (height - 4) / box.h);
    const w = box.w * scale, h = box.h * scale;
    Object.assign(frame, { width, height, margin: 0, x: (width - w) / 2, y: (height - h) / 2, w, h });
  }
  const artwork = alphaBounds(pixels.data, sw, sh, 1, 256, box);
  if (artwork) frame.artwork = {
    x: (artwork.x - box.x) * frame.w / box.w, y: (artwork.y - box.y) * frame.h / box.h,
    w: artwork.w * frame.w / box.w, h: artwork.h * frame.h / box.h
  };
  const compositionScale = accessory ? 1 : settings.compositionScale ?? 1;
  if (compositionScale !== 1) frame.compositionScale = compositionScale;
  let output = canvas(frame.width * outputScale, frame.height * outputScale);
  let draw = output.getContext('2d', { willReadFrequently: true });
  draw.imageSmoothingQuality = 'high';
  function drawArtwork(ctx) {
    ctx.save();
    if (frame.renderInset && !accessory) {
      ctx.beginPath();
      ctx.rect(frame.renderInset, frame.renderInset, frame.width - 2 * frame.renderInset, frame.height - 2 * frame.renderInset);
      ctx.clip();
    }
    ctx.drawImage(source, box.x, box.y, box.w, box.h, frame.x, frame.y, frame.w, frame.h);
    ctx.restore();
  }
  draw.save();
  draw.scale(outputScale, outputScale);
  const directPlacement = !accessory && settings.artworkPlacement && compositionScale !== 1;
  if (directPlacement) {
    draw.translate(frame.width * (1 - compositionScale) / 2, frame.height * (1 - compositionScale) / 2);
    draw.scale(compositionScale, compositionScale);
  }
  const activeText = settings.textParts?.some(part => part.text);
  const textBoxes = activeText ? drawLetteredImage(draw, settings.textParts, () => drawArtwork(draw)) : [];
  if (!activeText) drawArtwork(draw);
  draw.restore();
  let textBase;
  if (interactive && activeText) {
    const base = canvas(frame.width, frame.height);
    const context = base.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    drawArtwork(context);
    textBase = new Blob([context.getImageData(0, 0, base.width, base.height).data]);
    base.width = base.height = 1;
  }
  if (compositionScale !== 1 && !directPlacement) {
    const composition = output;
    output = canvas(composition.width, composition.height);
    draw = output.getContext('2d', { willReadFrequently: true });
    draw.imageSmoothingQuality = 'high';
    const inset = (1 - compositionScale) / 2;
    draw.drawImage(composition, output.width * inset, output.height * inset,
      output.width * compositionScale, output.height * compositionScale);
    composition.width = composition.height = 1;
  }
  const pixelsOut = draw.getImageData(0, 0, output.width, output.height);
  let scan = scanOutput(pixelsOut.data, output.width, output.height);
  const touchesFrame = scan.edge;
  if (!scan.transparent) {
    // Fully opaque emoji need a transparent rim, at either export density.
    const { width, height } = output;
    draw.clearRect(0, 0, width, outputScale);
    draw.clearRect(0, height - outputScale, width, outputScale);
    draw.clearRect(0, 0, outputScale, height);
    draw.clearRect(width - outputScale, 0, outputScale, height);
    pixelsOut.data.set(draw.getImageData(0, 0, width, height).data);
    scan = scanOutput(pixelsOut.data, width, height);
  }
  if (thumbnailSize) {
    const scale = thumbnailSize / Math.max(output.width, output.height);
    const thumb = canvas(Math.round(output.width * scale), Math.round(output.height * scale));
    const context = thumb.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.drawImage(output, 0, 0, thumb.width, thumb.height);
    const png = await encodePNG(context.getImageData(0, 0, thumb.width, thumb.height).data, thumb.width, thumb.height);
    source.width = source.height = output.width = output.height = thumb.width = thumb.height = 1;
    return { png, ...(fontWarnings.length ? { fontWarnings } : {}) };
  }
  if (outputScale === 4) {
    const png = await encodePNG(pixelsOut.data, output.width, output.height);
    source.width = source.height = output.width = output.height = 1;
    return { png, ...(fontWarnings.length ? { fontWarnings } : {}) };
  }
  const blank = scan.visible < 3 || (!textBoxes.length && (!bounds || bounds.count < Math.max(3, sw * sh * .0005)));
  const boundarySides = cropBoundarySides(pixels.data, sw, sh, settings);
  const boundary = boundarySides.length > 0;
  // For stamps the visible placement already stays inside the guide, even when transparent padding extends past the frame.
  const clipped = !frame.margin && (frame.x < -.01 || frame.y < -.01 || frame.x + frame.w > frame.width + .01 || frame.y + frame.h > frame.height + .01);
  const warnings = [
    ...(fontWarnings.length ? ['読み込めなかったフォント（代替表示）: ' + [...new Set(fontWarnings)].join('、')] : []),
    ...(textBoxes.map(boundsForTextBox).some(box => box.left < 0 || box.top < 0 || box.right > frame.width || box.bottom > frame.height)
      ? ['文字の一部が提出枠からはみ出しています。位置やサイズを調整してください。'] : []),
    ...(blank ? [originalScan.visible ? '空白に近く、絵が見当たりません。' : '元の画像が全面透明です。'] : []),
    ...(!blank && boundary ? ['絵が切り出しの境界（' + boundarySides.join('・') + '）に触れています。絵が欠けていなければ、そのまま提出できます。'] : []),
    ...(!blank && (clipped || touchesFrame || (compositionScale === 1 && frame.margin && frame.renderInset === 0 && [frame.x - frame.travel.left, frame.travel.right - frame.x, frame.y - frame.travel.top, frame.travel.bottom - frame.y].some(distance => distance < 1e-7))) ? [clipped ? '提出枠から絵がはみ出しています。' : '提出画像の端に絵が触れています。'] : [])
  ];
  let left = frame.width, top = frame.height, right = -1, bottom = -1;
  for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
    if (!pixelsOut.data[(y * frame.width + x) * 4 + 3]) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const margins = right < 0 ? null : [top, frame.width - 1 - right, frame.height - 1 - bottom, left];
  if (!blank && frame.margin) {
    const { x, y, w, h } = frame.visible;
    const nearest = compositionScale === 1
      ? Math.min(x, y, frame.width - x - w, frame.height - y - h)
      : Math.min(...margins);
    if (nearest < frame.margin - 1e-7) {
      warnings.push('絵が10pxの余白ガイドを超えています。公式の推奨は10px以上の余白です。');
    }
  }
  const png = await encodePNG(pixelsOut.data, frame.width, frame.height);
  const hash = !blank && globalThis.crypto?.subtle
    ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixelsOut.data)), byte => byte.toString(16).padStart(2, '0')).join('') : null;
  let motionImage, motionText, motionBehind;
  if (interactive) {
    // Keep the uncut foreground available so a drag can bring clipped pixels back into view.
    const ratio = Math.min(1, 512 / Math.max(box.w, box.h));
    const motion = canvas(Math.max(1, Math.round(box.w * ratio)), Math.max(1, Math.round(box.h * ratio)));
    const brush = motion.getContext('2d');
    brush.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, motion.width, motion.height);
    motionImage = await encodePNG(brush.getImageData(0, 0, motion.width, motion.height).data, motion.width, motion.height);
    motion.width = motion.height = 1;
    async function renderMotionText(parts) {
      if (!parts.some(part => part.text)) return undefined;
      const layer = canvas(frame.width, frame.height);
      const text = layer.getContext('2d', { willReadFrequently: true });
      drawTextParts(text, parts);
      const png = await encodePNG(text.getImageData(0, 0, frame.width, frame.height).data, frame.width, frame.height);
      layer.width = layer.height = 1;
      return png;
    }
    if (textBoxes.length) {
      motionText = await renderMotionText(settings.textParts.filter(part => part.layer !== 'back'));
      motionBehind = await renderMotionText(settings.textParts.filter(part => part.layer === 'back'));
    }
  }
  // Release the large temporary canvas as soon as this cell is done.
  source.width = source.height = 1;
  return { png, frame, crop, ...(textBoxes.length ? { textBoxes, fontWarnings, ...(textBase ? { textBase } : {}) } : {}), ...(motionImage ? { motionImage, motionText, motionBehind, sourceSize } : {}), result: { format: 'PNG', color: 'RGB', dpi: 96, width: frame.width, height: frame.height, blank, margins, boundary, suggestedThreshold, edge: clipped || touchesFrame, transparent: scan.transparent > 0, hash, warnings } };
}
