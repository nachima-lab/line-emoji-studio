import { processImage } from './image-render.mjs';

self.onmessage = async ({ data }) => {
  try {
    if (typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') {
      self.postMessage({ unsupported: true });
      return;
    }
    const result = await processImage(data, progress => self.postMessage({ progress }));
    self.postMessage({ result });
  } catch {
    self.postMessage({ error: '画像を読み込むか、判定する処理に失敗しました。ファイルを確認して再試行してください。' });
  }
};
