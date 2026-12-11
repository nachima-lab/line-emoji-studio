import { customFontId } from './custom-fonts.mjs';
import { fonts } from './text-fonts.mjs';
import { requireValue, uuid } from './model.mjs';

export const textStyle = {
  fontId: 'noto', weight: 700, size: 30, color: '#FFFFFF',
  outline: { enabled: true, color: '#172A26', width: 1 },
  letterSpacing: 0, lineHeight: 1.2, direction: 'horizontal'
};
const validId = value => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
export const validColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const between = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;

function baseStyle(value) {
  return record(value) && (fonts.some(font => font.id === value.fontId && font.weights.includes(value.weight)) || customFontId(value.fontId) && value.weight === 400)
    && validColor(value.color) && record(value.outline) && typeof value.outline.enabled === 'boolean'
    && validColor(value.outline.color) && between(value.outline.width, 0, 30);
}
export function validTextStyle(value) {
  return baseStyle(value) && between(value.size, 4, 300) && between(value.letterSpacing, -20, 80)
    && between(value.lineHeight, .5, 4) && ['horizontal','vertical'].includes(value.direction);
}
export const presetStyle = ({ fontId, weight, color, outline }) => ({ fontId, weight, color, outline });
export const recentTextStyle = part => ({ ...presetStyle(part), size: part.size, letterSpacing: part.letterSpacing,
  lineHeight: part.lineHeight, direction: part.direction });
export function createTextPart(style = textStyle, text = '') {
  return { ...textStyle, ...style, id: uuid(), text, x: 12, y: 12, rotation: 0, align: 'left' };
}
function validPart(part) {
  return validTextStyle(part) && validId(part.id) && typeof part.text === 'string' && part.text.length <= 500
    && between(part.x, -2000, 2000) && between(part.y, -2000, 2000) && between(part.rotation, -180, 180)
    && (part.layer === undefined || ['front', 'back'].includes(part.layer))
    && ['left','center','right'].includes(part.align) && (part.presetId === undefined || validId(part.presetId));
}
function entries(value, validate, limit) {
  return Array.isArray(value) && value.length <= limit && value.every(validate)
    && new Set(value.map(entry => entry.id)).size === value.length;
}
export function validateTextParts(value) {
  requireValue(value === undefined || entries(value, validPart, 24), '文字パーツの色・書式・位置・件数などに無効な値があります。');
}
export function validateTextPresets(value) {
  requireValue(value === undefined || entries(value, item => baseStyle(item) && validId(item.id) &&
    typeof item.name === 'string' && !!item.name.trim() && item.name.length <= 60, 100), '文字プリセットの名前・書式・件数などに無効な値があります。');
}
export function validateRecentTextStyle(value) {
  requireValue(value === undefined || validTextStyle(value), '最後に使った文字スタイルに無効な値があります。');
}

export function validateRecentTextColors(value) {
  requireValue(value === undefined || Array.isArray(value) && value.length <= 8 && value.every(validColor)
    && new Set(value.map(color => color.toUpperCase())).size === value.length, '最近使った文字色に無効な値があります。');
}

export function rememberTextColor(colors, value) {
  const color = value.toUpperCase();
  return [color, ...colors.filter(previous => previous.toUpperCase() !== color)].slice(0, 8);
}
