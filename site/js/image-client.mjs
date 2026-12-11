import { fetchTextFonts } from './text-fonts.mjs';
import { processImage } from './image-render.mjs';

export function imageProcessor() {
  let worker;
  let active;
  let fallback = typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function';
  function cancel() {
    worker?.terminate();
    worker = undefined;
    active?.(new Error('画像処理を中断しました。'));
  }
  function run(data, onProgress = () => {}) {
    cancel();
    return new Promise((resolve, reject) => {
      let timer;
      function watch() {
        clearTimeout(timer);
        timer = setTimeout(() => {
          worker?.terminate();
          worker = undefined;
          finish(new Error('画像判定が時間内に完了しませんでした。再試行するか、画像を目視で確認してください。'));
        }, 35000);
      }
      const finish = (error, result) => {
        clearTimeout(timer);
        if (active !== finish) return;
        active = undefined;
        if (error) reject(error);
        else resolve(result);
      };
      active = finish;
      watch();
      function progress(message) {
        if (active !== finish) return;
        watch();
        onProgress(message);
      }
      function useFallback() {
        setTimeout(() => {
          if (active !== finish) return;
          processImage(data, progress).then(result => finish(null, result), () =>
            finish(new Error('画像を読み込めませんでした。ファイルを差し替えるか再試行してください。')));
        }, 0);
      }
      async function start() {
        if (data.settings?.textParts?.some(part => part.text)) {
          data = { ...data, textFonts: await fetchTextFonts(data.settings.textParts, data.customFonts) };
          if (active !== finish) return;
        }
        if (fallback) {
          useFallback();
          return;
        }
        try {
          worker = new Worker(new URL('./image-worker.mjs', import.meta.url), { type: 'module' });
          worker.onmessage = ({ data: message }) => {
            if (active !== finish) return;
            if (message.progress) progress(message.progress);
            else {
              worker.terminate();
              worker = undefined;
              if (message.unsupported) { fallback = true; useFallback(); }
              else if (message.error) finish(new Error(message.error));
              else finish(null, message.result);
            }
          };
          worker.onerror = event => {
            event.preventDefault();
            if (active !== finish) return;
            worker.terminate();
            worker = undefined;
            fallback = true;
            if (active === finish) useFallback();
          };
          worker.postMessage(data);
        } catch {
          worker?.terminate();
          worker = undefined;
          fallback = true;
          useFallback();
        }
      }
      start().catch(error => finish(error));
    });
  }
  return { run, cancel };
}
