import { test as base, expect, chromium, webkit } from 'playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import JSZip from 'jszip';
import { testPng, pngChunk } from './fixtures/image-inputs.mjs';

async function openPanel(page, name) {
  const panel = page.locator('summary').and(page.getByText(name, { exact: true }));
  if (name === '決めごとを開く' && await page.getByText('決めごとを閉じる', { exact: true }).isVisible()) return;
  await panel.waitFor();
  if (!await panel.evaluate(node => node.parentElement.open)) await panel.click();
}


const test = base.extend({
  studio: async ({ browserName }, use, info) => {
    const path = await mkdtemp(join(tmpdir(), 'phase3-studio-'));
    const { baseURL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, launchOptions } = info.project.use;
    let context;
    try {
      context = await (browserName === 'webkit' ? webkit : chromium).launchPersistentContext(path,
        { baseURL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, ...launchOptions });
      await use(context.pages()[0]);
    } finally {
      await context?.close();
      await rm(path, { recursive: true, force: true });
    }
  }
});
async function makeSet(page) {
  await page.goto('./');
  await page.getByRole('link', { name: 'スタンプを作る' }).click();
  await page.getByText('シリーズ名を手入力する', { exact: true }).click();
  await page.getByLabel('シリーズ名', { exact: true }).fill('検証シリーズ');
  await page.getByRole('button', { name: 'シリーズを作成する' }).click();
  await openPanel(page, '作品セットを作る');
  await page.getByLabel('作品セット名', { exact: true }).fill('検証作品');
  await page.getByRole('button', { name: '作品セットを作成する' }).click();
  await expect(page.getByRole('heading', { name: '検証作品', exact: true })).toBeVisible();
  return page.url();
}
const submitRoute = page => page.getByRole('link', { name: '提出準備・最終チェックとZIP' });
const check = page => page.getByRole('button', { name: '最終チェックを実行する' });
const saveZIP = page => page.getByRole('button', { name: '提出用ZIPを保存する', exact: true });
async function download(page, button) {
  const next = page.waitForEvent('download');
  await page.getByRole('button', { name: button, exact: true }).click();
  const completed = await next;
  return { name: completed.suggestedFilename(), data: await readFile(await completed.path()) };
}
function file(name, buffer) { return { name, buffer, mimeType: 'image/png' }; }

test('最終チェックの阻止、スタンプのZIPと実測、ワンタップ受け渡し、選択と復元', async ({ studio: page }) => {
  test.setTimeout(90000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.copied = value; } } });
  });
  const workUrl = await makeSet(page);
  await page.getByRole('link', { name: '001 の設計を編集', exact: true }).click();
  await page.getByLabel('文言', { exact: true }).fill('おはよう');
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await submitRoute(page).click();
  await expect(saveZIP(page)).toBeDisabled();
  await check(page).click();
  await expect(page.getByText('直すところ — 枚数', { exact: true })).toBeVisible();
  await expect(page.getByText(/未選択。tab\.png を生成できないため実測できません/)).toBeVisible();
  await expect(page.getByText(/提出画像の作成 0\/10枚。.*ZIPを生成できず、容量は実測できません/)).toBeVisible();
  const checkCard = page.locator('section').filter({ has: check(page) });
  expect(await checkCard.innerText()).not.toMatch(/null/);
  await expect(page.getByText('2桁のまま、このままで大丈夫です。')).toBeVisible();
  await page.getByRole('button', { name: '公開情報の相談文をコピーする' }).click();
  await expect(page.getByText('コピーしました。', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.copied)).toContain('検証作品');
  await expect(page.getByRole('button', { name: /販売情報テキストを保存する|番号・文言・使用場面・タグの一覧を保存する/ })).toHaveCount(0);
  await expect(saveZIP(page)).toBeDisabled();
  await page.goto(workUrl);
  await page.getByRole('link', { name: '画像制作・画像を取り込む' }).click();
  await page.getByRole('link', { name: 'バラ画像を追加・差し替えする' }).click();
  const inputs = Array.from({ length: 8 }, (_, i) => file(String(i + 1).padStart(3, '0') + (i === 1 ? '_edge_touch' : '') + '.png',
    testPng({ width: 96 + i * 21, height: 96 })));
  await page.getByLabel('バラ画像を選ぶ（複数可）').setInputFiles(inputs);
  await expect(page.getByLabel('002_edge_touch.png の割り当て番号')).toHaveValue('002');
  await page.getByRole('button', { name: '割り当てた画像を登録する' }).click();
  await expect(page.getByText('8件を登録しました。', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  await expect(page.getByText('8件の判定が完了しました。')).toBeVisible();
  await page.getByRole('button', { name: '番号を選ぶモードを開く' }).click();
  for (let n = 1; n <= 8; n++) await page.getByLabel(String(n).padStart(3, '0') + ' を選ぶ', { exact: true }).check();
  await page.getByRole('button', { name: '選んだ画像をOKにする' }).click();
  await expect(page.getByText('画像 8/8・OK 8/8', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await submitRoute(page).click();
  await check(page).click();
  await expect(page.getByText(/提出画像の作成 8\/10枚。.*ZIPを生成できず/)).toBeVisible();
  const sizeCheck = page.locator('details').filter({ has: page.getByText('直すところ — 書き出しサイズ', { exact: true }) }).last();
  await sizeCheck.getByText('この項目の画像別実測値と測定状況').click();
  await expect(sizeCheck.getByText(/370×320px.*96\.01dpi・RGB/).first()).toBeVisible();
  await expect(sizeCheck.getByText('実測不可 — 画像が未選択です。').first()).toBeVisible();
  await page.getByRole('combobox', { name: 'タブ画像', exact: true }).selectOption('001');
  await expect(page.getByAltText('tab.png のプレビュー')).toBeVisible();
  await page.getByLabel('メイン画像の専用画像を選ぶ').setInputFiles(file('専用.png', testPng()));
  await expect(page.getByAltText('main.png のプレビュー')).toBeVisible();
  await page.getByRole('checkbox', { name: /001/ }).check();
  await expect(page.getByAltText('001 のおすすめ画像')).toBeVisible();
  // Force one rendered output over 1MB without changing its dimensions or pixels.
  const padding = pngChunk('tEXt', Buffer.concat([Buffer.from('Fixture\0'), Buffer.alloc(1_000_000, 65)]));
  await page.evaluate(base64 => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      set onmessage(callback) {
        super.onmessage = event => {
          const output = event.data.result;
          if (output?.png) {
            window.Worker = NativeWorker;
            const extra = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
            output.png = new Blob([output.png.slice(0, -12), extra, output.png.slice(-12)], { type: 'image/png' });
          }
          callback(event);
        };
      }
    };
  }, padding.toString('base64'));
  await check(page).click();
  await expect(page.getByText('直すところ — PNG容量', { exact: true })).toBeVisible({ timeout: 25000 });
  await expect(page.getByText(/01\.png — .*上限1MB/)).toBeVisible();
  await expect(saveZIP(page)).toBeDisabled();
  await check(page).click();
  await expect(page.getByText('最終チェックが完了しました。')).toBeVisible({ timeout: 25000 });
  await expect(page.getByText('すべて合格しました。提出用ZIPを保存できます。')).toBeVisible();
  await page.getByText('ZIPに入る画像と大きさ・解像度').click();
  await expect(page.getByText(/370×320px.*96\.01dpi・RGB/).first()).toBeVisible();
  const { name, data } = await download(page, '提出用ZIPを保存する');
  expect(name).toBe('検証作品-LINE提出用.zip');
  await expect(page.getByText(/検証作品-LINE提出用.zip を作成しました。容量/)).toBeVisible();
  const archive = await JSZip.loadAsync(data);
  expect(Object.keys(archive.files)).toEqual(['01.png','02.png','03.png','04.png','05.png','06.png','07.png','08.png','tab.png','main.png']);
  for (const [name, w, h] of [['01.png', 370, 320], ['tab.png', 96, 74], ['main.png', 240, 240]]) {
    const png = await archive.file(name).async('nodebuffer');
    expect([png.readUInt32BE(16), png.readUInt32BE(20), png[25]]).toEqual([w,h,6]);
    expect(png.readUInt32BE(png.indexOf('pHYs') + 4)).toBe(3780);
  }
  expect(await checkCard.innerText()).not.toMatch(/null/);
  await expect(page.getByAltText('01.png の提出画像')).toHaveCount(0);
  await page.getByText('番号×提出画像の対応一覧を開く').click();
  await page.getByRole('button', { name: /01\.png の提出画像/ }).click();
  const dialog = page.getByRole('dialog', { name: '01.png' });
  await expect(dialog.getByRole('img')).toBeVisible();
  await dialog.getByLabel('プレビュー背景').selectOption('black');
  await expect(dialog.locator('.image-preview')).toHaveClass(/image-black/);
  await dialog.getByLabel('表示サイズ').selectOption('small');
  await expect(dialog.getByRole('img')).toHaveClass('image-small');
  await dialog.getByRole('button', { name: '画像を閉じる' }).click();
  await expect(dialog).toBeHidden();
  const preview = await page.getByAltText('01.png の提出画像').evaluate(async node =>
    Array.from(new Uint8Array(await (await fetch(node.src)).arrayBuffer())));
  expect(Buffer.from(preview)).toEqual(await archive.file('01.png').async('nodebuffer'));
  const handoff = await download(page, '申請代行に渡す3点セットを保存する');
  const handoffZip = await JSZip.loadAsync(handoff.data);
  expect(Object.keys(handoffZip.files)).toHaveLength(3);
  const sales = await handoffZip.file('検証作品-販売情報.txt').async('string');
  expect(sales).toContain('おすすめ — 001');
  expect(sales).toContain('価格 — ¥190');
  expect(await handoffZip.file('検証作品-作品一覧.txt').async('string')).toContain('001｜おはよう｜｜おはよう');
  await page.getByRole('combobox', { name: 'スタンプZIPの連番桁数' }).selectOption('3');
  await expect(page.getByText('再チェックが必要です。', { exact: false })).toBeVisible();
  await expect(saveZIP(page)).toBeDisabled();
  await page.goto(workUrl);
  await openPanel(page, '控えの保存');
  const backup = await download(page, 'バックアップZIPを書き出す');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles({ name: 'backup.zip', buffer: backup.data, mimeType: 'application/zip' });
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await submitRoute(page).click();
  await expect(page.getByAltText('main.png のプレビュー')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /001/ })).toBeChecked();
});

test('タグ、公開情報、半角換算とDBの自動再接続', async ({ studio: page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.copied = value; } } });
  });
  const workUrl = await makeSet(page);
  await page.getByRole('link', { name: '001 の設計を編集', exact: true }).click();
  await page.getByLabel('文言', { exact: true }).fill('おはよう');
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await submitRoute(page).click();
  await page.getByRole('link', { name: '番号ごとのタグを設定する' }).click();
  await expect(page.getByRole('checkbox', { name: 'おはよう', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'この番号の下書きを保存する' }).click();
  await expect(page.getByRole('heading', { name: '選択中 1/9' })).toBeVisible();
  await openPanel(page, 'カテゴリから探す');
  const unselected = page.locator('.tag-list').last().locator('input:not(:checked)');
  for (let i = 1; i < 9; i++) await unselected.first().click();
  await expect(page.getByRole('heading', { name: '選択中 9/9' })).toBeVisible();
  await unselected.first().click();
  await expect(page.getByText('タグは9個までです。', { exact: false })).toBeVisible();
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: '候補を計算して全番号に使う' }).click();
  await expect(page.getByRole('heading', { name: '選択中 9/9' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '候補を計算して全番号に使う' }).click();
  await expect(page.getByText('全番号のタグを更新しました。')).toBeVisible();
  await page.getByRole('link', { name: '提出準備に戻る' }).click();
  await page.getByRole('link', { name: '公開情報を編集する' }).click();
  await page.getByRole('button', { name: '相談文をコピーする' }).click();
  await expect.poll(() => page.evaluate(() => window.copied)).toContain('半角1・全角2');
  const id = workUrl.split('/').at(-1);
  await page.getByLabel('登録用JSON').fill(JSON.stringify({ version: 1, workSetId: id, productType: 'sticker', titleEn: 'Bird', titleJa: '鳥' }));
  await page.getByRole('button', { name: 'ChatGPTの答えを取り込む' }).click();
  await expect(page.getByLabel('日本語タイトル')).toHaveValue('鳥');
  await page.getByLabel('英語説明文').fill('x'.repeat(161));
  await page.getByLabel('日本語タイトル').fill('鳥'.repeat(21));
  await page.getByLabel('クリエイター名').fill('鳥'.repeat(26));
  await page.getByLabel('コピーライト').fill('A-B');
  for (const value of ['161/160','42/40','52/50','半角英数字以外']) await expect(page.getByText(value, { exact: false }).last()).toBeVisible();
  await page.getByRole('link', { name: '提出準備に戻る' }).click();
  await check(page).click();
  await expect(page.getByText('直すところ — 公開情報', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: '設定', exact: true }).click();
  await page.getByRole('link', { name: '保存診断を開く' }).click();
  await page.getByRole('button', { name: 'DBを閉じて再接続を確認する' }).click();
  await expect(page.getByText('DBに自動再接続して保存しました。再接続回数 1回')).toBeVisible();
  await expect(page.locator('#save-status')).toHaveAttribute('data-state', 'saved');
});

test('Phase 4の控えから相談・4言語取込・申請予定・提出用ZIPへ進める', async ({ studio: page }) => {
  test.setTimeout(90000);
  await page.goto('./');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles(
    new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url).pathname);
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await page.getByRole('link', {name:'ChatGPTで相談する', exact:true}).click();
  await expect(page.getByLabel('相談文の全文').first()).toHaveValue(/Yes\/No[\s\S]*Phase 4検証スタンプ/);
  await page.getByRole('link', { name: 'この作品の参照画像を用意する' }).click();
  await openPanel(page, 'コピーする相談文を確認する');
  await expect(page.getByLabel('参照画像の相談文の全文')).toHaveValue(/画風（質感・雰囲気・色感）/);
  await openPanel(page, '作品の状態と申請予定日を変更する');
  await page.getByLabel('作品の状態').selectOption('reviewing');
  await page.getByLabel('申請予定日').fill('2026-12-20');
  await page.getByRole('link', {name:'申請予定を見る'}).click();
  await expect(page.getByText('2026-12-20・審査中')).toBeVisible();
  await page.getByRole('link', {name:'Phase 4検証スタンプ'}).click();
  const id = page.url().split('/').at(-1);
  await page.getByRole('link', {name:'公開情報・販売情報を編集'}).click();
  await expect(page.getByLabel('相談文の全文')).toHaveValue(/Muse用一括コピー/);
  await page.getByLabel('登録用JSON').fill(JSON.stringify({
    version:1, workSetId:id, productType:'sticker', titleJa:'鳥', titleEn:'Bird', titleTh:'นก', titleZhHant:'鳥兒',
    descriptionTh:'คำ', descriptionZhHant:'說明', descriptionJa:'試し', descriptionEn:'Test', character:'トリ', taste:'挨拶'
  }));
  await page.getByRole('button', {name:'ChatGPTの答えを取り込む'}).click();
  await expect(page.getByLabel('タイ語タイトル')).toHaveValue('นก');
  await expect(page.getByLabel('繁体字説明文')).toHaveValue('說明');
  await expect(page.getByRole('combobox', {name:'キャラクター', exact:true})).toHaveValue('トリ');
  await page.getByRole('link', {name:'提出準備に戻る'}).click();
  await openPanel(page, 'タブ画像を画像で選ぶ');
  await expect(page.getByAltText('001 の画像').first()).toHaveAttribute('src', /^data:image\/png;base64,/);
  await check(page).click();
  await expect(page.getByRole('heading', {name:'全項目合格'})).toBeVisible({ timeout:25000 });
  const zip = await download(page, '提出用ZIPを保存する');
  expect(Object.keys((await JSZip.loadAsync(zip.data)).files)).toEqual(['01.png','02.png','03.png','04.png','05.png','06.png','07.png','08.png','tab.png','main.png']);
});

test('提出画像の選択サムネイルは文字と絵を合成した提出枠を縮小する', async ({ studio: page }) => {
  const { createTextPart } = await import('../site/js/text-model.mjs');
  const zip = await JSZip.loadAsync(await readFile(new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url)));
  const manifest = JSON.parse(await zip.file('design.json').async('string'));
  const first = manifest.work.designs[0];
  const part = { ...createTextPart(undefined, 'ABC'), x: 200, y: 25, size: 46, color: '#FF0000' };
  first.imageProduction = { ...first.imageProduction, settings: { ...first.imageProduction?.settings, textParts: [part] } };
  zip.file('design.json', JSON.stringify(manifest));
  await page.goto('./');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles({
    name: 'with-text.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await submitRoute(page).click();
  await openPanel(page, 'タブ画像を画像で選ぶ');
  await openPanel(page, 'メイン画像を画像で選ぶ');
  const thumbnails = page.getByAltText('001 の画像', { exact: true });
  await expect(thumbnails).toHaveCount(3);
  for (const thumbnail of await thumbnails.all()) await expect(thumbnail).toHaveJSProperty('naturalWidth', 64);
  const noText = page.getByAltText('002 の画像', { exact: true }).first();
  await expect(noText).toHaveJSProperty('naturalHeight', 55);
  const { data } = await (async () => {
    await check(page).click();
    await expect(saveZIP(page)).toBeEnabled();
    return download(page, '提出用ZIPを保存する');
  })();
  const output = await JSZip.loadAsync(data);
  for (const [number, filename] of [['001', '01.png'], ['002', '02.png']]) {
    const png = await output.file(filename).async('base64');
    const comparison = await page.getByAltText(number + ' の画像', { exact: true }).first().evaluate(async (thumb, base64) => {
      const submitted = new Image();
      submitted.src = 'data:image/png;base64,' + base64;
      await submitted.decode();
      const canvas = document.createElement('canvas');
      canvas.width = thumb.naturalWidth;
      canvas.height = thumb.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(submitted, 0, 0, canvas.width, canvas.height);
      const expected = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(thumb, 0, 0);
      const actual = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let totalDifference = 0;
      const redPixels = { expected: 0, actual: 0 };
      for (let i = 0; i < actual.length; i += 4) {
        const a = actual[i + 3], e = expected[i + 3];
        totalDifference += Math.abs(a - e);
        for (let channel = 0; channel < 3; channel++) {
          totalDifference += Math.abs(actual[i + channel] * a - expected[i + channel] * e) / 255;
        }
        if (e > 128 && expected[i] > 200 && expected[i + 1] < 50 && expected[i + 2] < 50) redPixels.expected++;
        if (a > 128 && actual[i] > 200 && actual[i + 1] < 50 && actual[i + 2] < 50) redPixels.actual++;
      }
      return { meanDifference: totalDifference / actual.length, redPixels };
    }, png);
    expect(comparison.meanDifference, filename).toBeLessThan(2);
    if (number === '001') {
      expect(comparison.redPixels.expected).toBeGreaterThan(8);
      expect(comparison.redPixels.actual).toBeGreaterThan(8);
      expect(Math.abs(comparison.redPixels.expected - comparison.redPixels.actual)).toBeLessThan(10);
    }
  }
});

test('ダーク表示でも市松模様と提出ZIPが変わらない', async ({ studio: page }) => {
  await page.clock.setFixedTime(new Date('2026-12-13T12:00:00Z'));
  await page.goto('./');
  await page.getByLabel('表示テーマ').selectOption('light');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ')
    .setInputFiles(new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url).pathname);
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await submitRoute(page).click();
  await check(page).click();
  await expect(saveZIP(page)).toBeEnabled();
  const before = await download(page, '提出用ZIPを保存する');
  const checker = page.locator('.submission-accessory .image-checker').first();
  const colors = node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).backgroundImage];
  const light = await checker.evaluate(colors);
  await page.getByLabel('表示テーマ').selectOption('dark');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  expect(await checker.evaluate(colors)).toEqual(light);
  await expect(page.locator('h2.image-success')).toHaveText('全項目合格');
  await check(page).click();
  await expect(saveZIP(page)).toBeEnabled();
  expect((await download(page, '提出用ZIPを保存する')).data).toEqual(before.data);
});
