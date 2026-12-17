import { fontCSS } from './text-fonts.mjs';

const sideways = /^[ー〜～（）「」『』…A-Za-z0-9]$/u;
const punctuation = /^[、。]$/u;
const smallKana = /^[ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰ-ㇿ]$/u;
const usesTopRight = char => punctuation.test(char) || smallKana.test(char);
const half = /^[\x20-\x7e]$/u;
const align = (choice, slack) => choice === 'center' ? slack / 2 : choice === 'right' ? slack : 0;

export function layoutText(part, measure, inkBounds = () => null) {
  const { size, direction, lineHeight, letterSpacing } = part;
  const vertical = direction === 'vertical';
  const step = size * lineHeight;
  const lines = part.text.replace(/\r\n?/g, '\n').split('\n').map(line => {
    const chars = Array.from(line, char => ({ char, advance: vertical && !half.test(char) ? size * (punctuation.test(char) ? .6 : 1) : measure(char) }));
    let position = 0;
    const glyphs = chars.map(glyph => {
      const offset = position;
      position += Math.max(.5, glyph.advance + letterSpacing);
      return { ...glyph, offset };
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
      let x = vertical ? left + size / 2 : top + glyph.advance / 2;
      let y = vertical ? top + glyph.advance / 2 : index * step + size / 2;
      if (vertical && usesTopRight(glyph.char)) {
        // Canvas draws the horizontal glyph. Align its ink to the vertical cell,
        // accounting for the font's own bearings and baseline.
        const bounds = inkBounds(glyph.char);
        if (bounds && Number.isFinite(bounds.actualBoundingBoxRight) && Number.isFinite(bounds.actualBoundingBoxAscent)) {
          const inset = size * .12;
          x = left + size - inset - bounds.actualBoundingBoxRight;
          y = top + inset + bounds.actualBoundingBoxAscent;
        } else {
          x = left + size * .75;
          y = top + size * .25;
        }
      }
      return { char: glyph.char, x, y, angle: vertical && sideways.test(glyph.char) ? Math.PI / 2 : 0 };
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
    const { width, height, glyphs } = layoutText(part, char => ctx.measureText(char).width, char => ctx.measureText(char));
    boxes.push({ id: part.id, x: part.x, y: part.y, width, height, rotation: part.rotation });
    ctx.translate(part.x, part.y);
    if (part.rotation) {
      ctx.translate(width / 2, height / 2);
      ctx.rotate(part.rotation * Math.PI / 180);
      ctx.translate(-width / 2, -height / 2);
    }
    for (const { char, x, y, angle } of glyphs) {
      ctx.save();
      ctx.translate(x, y);
      if (angle) ctx.rotate(angle);
      if (part.outline.enabled && part.outline.width > 0) ctx.strokeText(char, 0, 0);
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
