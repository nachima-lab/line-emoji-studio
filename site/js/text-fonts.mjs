import { customFontId, effectiveFont } from './custom-fonts.mjs';
export const fonts = [
  ['dela','Dela Gothic One',[400]], ['reggae','Reggae One',[400]], ['rampart','Rampart One',[400]],
  ['mochiy','Mochiy Pop One',[400]], ['hachi','Hachi Maru Pop',[400]], ['rock','RocknRoll One',[400]],
  ['potta','Potta One',[400]], ['yusei','Yusei Magic',[400]], ['klee','Klee One',[400]], ['yuji','Yuji Boku',[400]],
  ['kaisei','Kaisei Decol',[400]], ['dot','DotGothic16',[400]], ['antique','Zen Antique',[400]],
  ['zen-maru','Zen Maru Gothic',[500,900]], ['rounded','M PLUS Rounded 1c',[500,800]],
  ['kiwi','Kiwi Maru',[400]], ['noto','Noto Sans JP',[400,700,900]], ['shippori','Shippori Mincho',[400]],
  ['chikara','851チカラヅヨク',[400]]
].map(([id,name,weights]) => ({ id, name, weights, files: Object.fromEntries(weights.map(weight => [weight, id + '-' + weight + '.woff2'])) }));

const cache = new Map();
const loaded = new Map();
const customBytes = new WeakMap();
const fontSet = () => globalThis.document?.fonts ?? globalThis.fonts;
const family = id => 'Studio-' + id;
export const fontCSS = (part, size = part.size) => part.weight + ' ' + size + 'px "' + family(part.fontId) + '", "' + family('noto') + '", sans-serif';

export async function fetchTextFonts(parts, custom = []) {
  if (!parts?.some(part => part.text)) return [];
  const required = new Map();
  for (const part of [...parts, { fontId: 'noto', weight: 400, text: '?' }]) {
    if (!part.text) continue;
    const effective = effectiveFont(part, custom);
    const extra = custom.find(row => row.fontId === part.fontId);
    if (extra) {
      required.set(effective.fontId, { id: effective.fontId, name: extra.name, weight: 400, file: effective.fontId, blob: extra.blob });
      continue;
    }
    const font = fonts.find(entry => entry.id === effective.fontId);
    const weight = effective.weight;
    if (font?.files[weight]) required.set(font.files[weight], { id: font.id, name: font.name, weight, file: font.files[weight] });
  }
  return Promise.all([...required.values()].map(async font => {
    if (font.blob) {
      const { blob, ...metadata } = font;
      if (!customBytes.has(blob)) customBytes.set(blob, blob.arrayBuffer());
      return { ...metadata, bytes: await customBytes.get(blob) };
    }
    if (!cache.has(font.file)) cache.set(font.file, fetch(new URL('../fonts/' + font.file, import.meta.url), { signal: AbortSignal.timeout?.(12000) })
      .then(response => { if (!response.ok) throw new Error('Font download failed'); return response.arrayBuffer(); })
      .catch(() => { cache.delete(font.file); return null; }));
    return { ...font, bytes: await cache.get(font.file) };
  }));
}
export const supportsTextFonts = () => typeof FontFace === 'function' && !!fontSet();
export async function installTextFonts(assets) {
  return (await Promise.all(assets.map(async asset => {
    if (!asset.bytes || !supportsTextFonts()) return asset.name;
    if (!loaded.has(asset.file)) loaded.set(asset.file, (async () => {
      const face = new FontFace(family(asset.id), asset.bytes, { weight: String(asset.weight) });
      await face.load();
      fontSet().add(face);
    })().catch(() => { loaded.delete(asset.file); throw new Error('Font registration failed'); }));
    try { await loaded.get(asset.file); return null; }
    catch { return asset.name; }
  }))).filter(Boolean);
}

export function missingCustomFont(parts, custom = []) {
  return parts?.some(part => part.text && customFontId(part.fontId) && !custom.some(font => font.fontId === part.fontId));
}
