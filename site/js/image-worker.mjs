import { supportsTextFonts } from './text-fonts.mjs';
import { processImage } from './image-render.mjs';

self.onmessage = async ({ data }) => {
  try {
    if (typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function' || (data.textFonts?.length && !supportsTextFonts())) {
      self.postMessage({ unsupported: true });
      return;
    }
    const result = await processImage(data, progress => self.postMessage({ progress }));
    if (result.fontWarnings?.some(name => data.textFonts?.some(font => font.name === name && font.bytes))) {
      self.postMessage({ unsupported: true });
    } else self.postMessage({ result });
  } catch {
    self.postMessage({ error: '画像を読み込むか、判定する処理に失敗しました。ファイルを確認して再試行してください。' });
  }
};
