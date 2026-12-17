import { fontCSS } from './text-fonts.mjs';

const sideways = /^[ー〜～（）「」『』…A-Za-z0-9]$/u;
const punctuation = /^[、。]$/u;
const smallKana = /^[ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰ-ㇿ]$/u;
const punctuationScale = 1.2;
const smallKanaScale = .8;
const rightShift = .07;
const kanaWeight = .035;
const half = /^[\x20-\x7e]$/u;
const align = (choice, slack) => choice === 'center' ? slack / 2 : choice === 'right' ? slack : 0;

export function layoutText(part, measure) {
  const { size, direction, lineHeight, letterSpacing } = part;
  const vertical = direction === 'vertical';
  const step = size * lineHeight;
  const lines = part.text.replace(/\r\n?/g, '\n').split('\n').map(line => {
    let position = 0;
    const chars = Array.from(line);
    const glyphs = chars.map((char, index) => {
      const offset = position;
      const mark = vertical && punctuation.test(char);
      const small = vertical && smallKana.test(char);
      let advance = vertical && !half.test(char) ? size : measure(char);
      // Fixed em offsets and advances keep placement independent of glyph bounds.
      if (mark) advance = size * .72;
      if (small) advance = size * (.76 - (smallKana.test(chars[index + 1]) ? .10 : 0));
      position += Math.max(.5, advance + letterSpacing);
      return { char, advance, offset, mark, small };
    });
    const last = glyphs.at(-1);
    return { glyphs, extent: last ? last.offset + last.advance : 0 };
  });
  const longest = Math.max(0, ...lines.map(line => line.extent));
  const cross = (lines.length - 1) * step + size;
  const glyphs = lines.flatMap((line, index) => {
    const offset = align(part.align, longest - line.extent);
    return line.glyphs.map(glyph => {
      const left = (lines.length - index - 1) * step;
      const top = glyph.offset + offset;
      const { mark, small } = glyph;
      const x = !vertical ? top + glyph.advance / 2
        : left + size * (mark ? .98 + rightShift : small ? .65 + rightShift : .50);
      const y = !vertical ? index * step + size / 2
        : mark ? top + size * .08 : small ? top + size * .28 : top + glyph.advance / 2;
      return { char: glyph.char, x, y, angle: vertical && sideways.test(glyph.char) ? Math.PI / 2 : 0,
        ...(mark ? { scale: punctuationScale, columnLeft: left } : small ? { scale: smallKanaScale, small } : {}) };
    });
  });
  return { width: vertical ? cross : longest, height: vertical ? longest : cross, glyphs };
}

export function drawTextParts(ctx, parts) {
  const boxes = [];
  for (const part of parts ?? []) {
    if (!part.text) continue;
    ctx.save();
    ctx.font = fontCSS(part);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.fillStyle = part.color;
    ctx.strokeStyle = part.outline.color;
    ctx.lineWidth = part.outline.width * 2 || 1;
    const { width, height, glyphs } = layoutText(part, char => ctx.measureText(char).width);
    boxes.push({ id: part.id, x: part.x, y: part.y, width, height, rotation: part.rotation });
    ctx.translate(part.x, part.y);
    if (part.rotation) {
      ctx.translate(width / 2, height / 2);
      ctx.rotate(part.rotation * Math.PI / 180);
      ctx.translate(-width / 2, -height / 2);
    }
    for (const { char, x, y, angle, scale, small, columnLeft } of glyphs) {
      ctx.save();
      if (columnLeft !== undefined) {
        ctx.beginPath();
        // Allow a little outline past the right edge, up to the next column.
        const clipWidth = part.size * (columnLeft + part.size >= width ? 1.12 : Math.max(1, Math.min(1.12, part.lineHeight)));
        ctx.rect(columnLeft, y - part.size, clipWidth, 2 * part.size);
        ctx.clip();
      }
      ctx.translate(x, y);
      if (angle) ctx.rotate(angle);
      if (scale) ctx.scale(scale, scale);
      if (small) ctx.lineWidth /= smallKanaScale;
      if (part.outline.enabled && part.outline.width > 0) ctx.strokeText(char, 0, 0);
      if (small) {
        ctx.strokeStyle = part.color;
        ctx.lineWidth = part.size * kanaWeight / smallKanaScale;
        ctx.strokeText(char, 0, 0);
      }
      ctx.fillText(char, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }
  return boxes;
}

export function drawLetteredImage(ctx, parts, drawArtwork) {
  const behind = drawTextParts(ctx, parts?.filter(part => part.layer === 'back'));
  drawArtwork();
  return [...behind, ...drawTextParts(ctx, parts?.filter(part => part.layer !== 'back'))];
}
