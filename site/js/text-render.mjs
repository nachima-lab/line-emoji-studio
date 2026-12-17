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
  const outline = part.outline?.enabled ? part.outline.width : 0;
  const lines = part.text.replace(/\r\n?/g, '\n').split('\n').map(line => {
    let position = 0;
    const glyphs = Array.from(line, char => {
      const offset = position;
      const mark = vertical && usesTopRight(char);
      const commaOrStop = mark && punctuation.test(char);
      const measured = mark ? inkBounds(char) : null;
      const bounds = measured && [measured.actualBoundingBoxRight, measured.actualBoundingBoxAscent,
        measured.actualBoundingBoxDescent].every(Number.isFinite) ? measured : null;
      let advance = vertical && !half.test(char) ? size : measure(char);
      if (mark) {
        // Use the original small glyph at full font size. Set its advance from
        // the ink height and leave breathing room around the unscaled outline.
        const minimum = size * (commaOrStop ? .6 : .68);
        const inkHeight = bounds ? bounds.actualBoundingBoxAscent + bounds.actualBoundingBoxDescent : 0;
        advance = Math.max(minimum, inkHeight + 2 * outline + size * .14 - Math.min(letterSpacing, 0));
      }
      position += Math.max(.5, advance + letterSpacing);
      return { char, advance, offset, bounds };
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
        const { bounds } = glyph;
        if (bounds) {
          const inset = size * .07 + outline;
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
