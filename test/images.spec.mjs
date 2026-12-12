import { createTextPart } from '../site/js/text-model.mjs';
import { test as base, expect, chromium, webkit } from 'playwright/test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import JSZip from 'jszip';
import { testPng, shiftedSheet } from './fixtures/image-inputs.mjs';

async function openPanel(page, name) {
  const panel = page.locator('summary').and(page.getByText(name, { exact: true }));
  if (name === '決めごとを開く' && await page.getByText('決めごとを閉じる', { exact: true }).isVisible()) return;
  await panel.waitFor();
  if (!await panel.evaluate(node => node.parentElement.open)) await panel.click();
}


const main = page => page.locator('main');
const saved = page => expect(page.locator('#save-status')).toHaveAttribute('data-state', 'saved');
const file = (name, buffer) => ({ name, buffer, mimeType: 'image/png' });
const imageTest = base.extend({
  profile: async ({ browserName }, use, info) => {
    const path = await mkdtemp(join(tmpdir(), 'phase2-images-'));
    const isWebKit = browserName === 'webkit';
    const { baseURL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, launchOptions } = info.project.use;
    let context;
    try {
      context = await (isWebKit ? webkit : chromium).launchPersistentContext(path,
        { baseURL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, ...launchOptions });
      await use({ context, page: context.pages()[0], path });
    } finally {
      await context?.close();
      await rm(path, { recursive: true, force: true });
    }
  }
});

async function makeSet(page, completed = false, kind = 'スタンプ') {
  await page.goto('./');
  await main(page).getByRole('link', { name: kind + 'を作る' }).click();
  await page.getByText('シリーズ名を手入力する', { exact: true }).click();
  await page.getByLabel('シリーズ名', { exact: true }).fill('検証シリーズ');
  await page.getByRole('button', { name: 'シリーズを作成する' }).click();
  await openPanel(page, '作品セットを作る');
  await page.getByLabel('作品セット名', { exact: true }).fill('検証作品');
  await page.getByRole('button', { name: '作品セットを作成する' }).click();
  await expect(main(page).getByRole('heading', { name: '検証作品', exact: true })).toBeVisible();
  const workUrl = page.url();
  if (completed) {
    await main(page).getByRole('link', { name: 'ChatGPTの答えを取り込む' }).click();
    const data = await readFile(new URL('./fixtures/' + (kind === 'スタンプ' ? 'sticker-8' : 'emoji-24') + '.json', import.meta.url), 'utf8');
    await page.getByLabel('設計JSONの貼り付け').fill(data);
    await page.getByRole('button', { name: '内容を確認', exact: true }).click();
    await page.getByRole('button', { name: 'この内容で一括更新' }).click();
    await expect(main(page).getByText('端末に保存しました。', { exact: false })).toBeVisible();
    await page.getByRole('link', { name: '作品セットに戻る' }).click();
  }
  return workUrl;
}

async function production(page) {
  await main(page).getByRole('link', { name: '画像制作・画像を取り込む' }).click();
}
async function loose(page) {
  await production(page);
  await main(page).getByRole('link', { name: 'バラ画像を追加・差し替えする' }).click();
}
const numberCard = (page, number) => main(page).locator('.review-grid > .card').filter({ has: page.getByRole('heading', { name: new RegExp('^' + number) }) });

async function reviewFrame(page, width, height) {
  const image = page.getByAltText('001 の提出画像', { exact: true });
  await expect.poll(() => image.evaluate(node => {
    const { width: shownWidth, height: shownHeight } = node.getBoundingClientRect();
    return node.naturalWidth === Number(node.getAttribute('width')) &&
      node.naturalHeight === Number(node.getAttribute('height')) && shownHeight > 0
      ? Math.abs(shownWidth - shownHeight * node.naturalWidth / node.naturalHeight)
      : Infinity;
  })).toBeLessThan(.05);
  await expect(image).toHaveAttribute('width', String(width));
  await expect(image).toHaveAttribute('height', String(height));
  await expect(image).toHaveCSS('object-fit', 'contain');
  await expect(image).toHaveClass(/image-checker/);
}

imageTest('バッチと生成指示、誤った分割、透明セル警告、画像を登録', async ({ profile: { page } }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.copied = value; } } });
  });
  await makeSet(page, true);
  await production(page);
  await page.getByLabel('今回作る個数').selectOption('4');
  await expect(main(page).getByText('対象番号 — 001、002、003、004', { exact: true })).toBeVisible();
  await page.getByLabel('今回作る個数').selectOption('8');
  await expect(main(page).getByText('対象番号 — 001、002、003、004、005、006、007、008', { exact: true })).toBeVisible();
  const prompt = page.getByLabel('指示文の全文');
  await expect(prompt).toHaveValue(/周囲に約10px/);
  await page.getByRole('button', { name: '指示文をコピーする' }).click();
  await expect.poll(() => page.evaluate(() => window.copied)).toContain('白または透明');
  const columns = page.getByLabel('列数');
  const rows = page.getByLabel('行数');
  await columns.fill('2');
  await columns.blur();
  await rows.fill('4');
  await rows.blur();
  await expect(prompt).toHaveValue(/2列×4行/);
  await page.getByRole('link', { name: 'シート画像を分割して取り込む' }).click();
  await expect(columns).toHaveValue('2');
  await expect(rows).toHaveValue('4');
  const sheet = page.getByLabel('シート画像を選ぶ');
  await sheet.setInputFiles(file('sheet-4x2.png', testPng({ cols: 4, rows: 2 })));
  await expect(main(page).getByText(/絵が切り出しの境界（[上下左右・]+）に触れています/).first()).toBeVisible();
  await columns.fill('4');
  await columns.blur();
  await rows.fill('2');
  await rows.blur();
  await expect(main(page).getByText('分割プレビューを作成しました。警告はありません。')).toBeVisible();
  await sheet.setInputFiles(file('sheet-transparent-cell-8.png', testPng({ cols: 4, rows: 2, blank: 7 })));
  await expect(main(page).getByText('分割プレビューを作成しました。警告 — 008')).toBeVisible();
  await expect(main(page).getByText('元の画像が全面透明です。')).toBeVisible();
  await page.getByRole('button', { name: 'この配置で画像を登録する' }).click();
  await expect(main(page).getByText('8件を登録しました。警告 — 008')).toBeVisible();
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  await expect(main(page).getByText('8件の判定が完了しました。')).toBeVisible();
  await reviewFrame(page, 370, 320);
  await expect(numberCard(page, '008').getByRole('button', { name: 'OKにする', exact: true })).toBeDisabled();
  await expect(numberCard(page, '008').getByText('空白の画像はOKにできません。')).toBeVisible();
});

imageTest('バラ画像の割当・差し替え・ボタン調整・判定再試行・画像ZIP復元', async ({ profile: { page } }) => {
  const original = testPng();
  const workUrl = await makeSet(page, false, '絵文字');
  await loose(page);
  let picker = page.getByLabel('バラ画像を選ぶ（複数可）');
  await picker.setInputFiles([file('001.png', original), file('任意名.png', original)]);
  await expect(page.getByLabel('001.png の割り当て番号')).toHaveValue('001');
  await expect(page.getByRole('button', { name: '割り当てた画像を登録する' })).toBeDisabled();
  await page.getByLabel('任意名.png の割り当て番号').selectOption('002');
  await page.getByRole('button', { name: '割り当てた画像を登録する' }).click();
  await expect(main(page).getByText('2件を登録しました。', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  await expect(main(page).getByText('2件の判定が完了しました。')).toBeVisible();
  await reviewFrame(page, 180, 180);
  await numberCard(page, '001').getByText('判定結果と理由').evaluate(summary => { summary.parentElement.open = true; });
  await expect(numberCard(page, '001').getByText('重複 — 002 と同じ出力')).toBeVisible();
  await numberCard(page, '001').getByRole('button', { name: 'OKにする', exact: true }).click();
  await expect(numberCard(page, '001').getByText('確認状態 — OK')).toBeVisible();
  await page.goto(workUrl);
  await loose(page);
  picker = page.getByLabel('バラ画像を選ぶ（複数可）');
  await picker.setInputFiles(file('1.png', original));
  await expect(main(page).getByText('001 の画像を差し替え、未確認に戻します。')).toBeVisible();
  await page.getByRole('button', { name: '割り当てた画像を登録する' }).click();
  await expect(main(page).getByText('1件を登録しました。', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  await expect(main(page).getByText('2件の判定が完了しました。')).toBeVisible();
  const first = numberCard(page, '001');
  await expect(first.getByText('確認状態 — 未確認')).toBeVisible();
  await first.getByText('画像の確認履歴').click();
  await expect(first.getByText('OK → 未確認・差し替えで未確認に戻した', { exact: false })).toBeVisible();
  await first.getByRole('link', { name: 'この画像を調整' }).click();
  await expect(page.getByText(/倍率 1\.00倍/)).toBeHidden();
  await openPanel(page, '詳しい数値を見る');
  await expect(main(page).getByText('倍率 1.00倍', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '右に移動' }).click();
  await page.getByRole('button', { name: '倍率を上げる' }).click();
  await openPanel(page, '詳しい数値を見る');
  await expect(main(page).getByText('倍率 1.05倍', { exact: false })).toBeVisible();
  await openPanel(page, '詳しい数値を見る');
  await expect(main(page).getByText('提出枠 180×180px', { exact: false })).toBeVisible();
  await page.getByLabel('プレビュー背景').selectOption('black');
  await expect(main(page).locator('.image-gesture-plane')).toHaveClass(/image-black/);
  await page.getByLabel('表示サイズ').selectOption('small');
  await expect(main(page).getByAltText('提出画像のプレビュー')).toHaveClass('image-small');
  await main(page).getByText('白背景の透過設定').click();
  await page.getByLabel('白を消すしきい値（128〜255）').fill('250');
  await page.getByLabel('白を消すしきい値（128〜255）').blur();
  await expect(main(page).getByText('提出画像のプレビューを更新しました。')).toBeVisible();
  await saved(page);
  await page.reload();
  await openPanel(page, '詳しい数値を見る');
  await expect(main(page).getByText('倍率 1.05倍', { exact: false })).toBeVisible();

  await page.getByRole('link', { name: '設定', exact: true }).click();
  await page.getByRole('link', { name: '保存診断を開く' }).click();
  await page.getByRole('button', { name: '画像判定の失敗を再現する' }).click();
  await expect(main(page).getByText('判定できなかった番号 — 001', { exact: false })).toBeVisible();
  await expect(first.getByText('判定できません — ', { exact: false })).toBeVisible();
  await first.getByRole('button', { name: '目視確認へ切り替える' }).click();
  await first.getByRole('button', { name: '目視で確認した画像をOKにする' }).click();
  await expect(first.getByText('確認状態 — OK')).toBeVisible();
  await first.getByRole('button', { name: 'この画像のチェックをやり直す' }).click();
  await expect(main(page).getByText('1件の判定が完了しました。', { exact: true })).toBeVisible();
  await main(page).getByRole('button', { name: '番号を選ぶモードを開く' }).click();
  await first.getByLabel('001 を選ぶ').check();
  await page.getByRole('button', { name: '選んだ画像を要修正にする' }).click();
  await expect(first.getByText('確認状態 — 要修正')).toBeVisible();
  await page.getByRole('button', { name: '選んだ画像の作り直し指示を作る' }).click();
  await expect(page.getByLabel('指示文の全文')).toHaveValue(/001（設計未完成）/);
  await page.goto(workUrl);
  const next = page.waitForEvent('download');
  await openPanel(page, '控えの保存');
  await page.getByRole('button', { name: 'バックアップZIPを書き出す' }).click();
  const backup = await readFile(await (await next).path());
  const zip = await JSZip.loadAsync(backup);
  const design = JSON.parse(await zip.file('design.json').async('string'));
  expect(design.schemaVersion).toBe(1);
  expect(design.images).toHaveLength(2);
  expect(design.work.designs[0].imageProduction.settings).toMatchObject({ x: 4, scale: 1.05, threshold: 250 });
  expect(design.work.designs[0].imageReview).toBe('fix');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles({ name: 'backup.zip', buffer: backup, mimeType: 'application/zip' });
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await page.getByRole('link', { name: '画像確認・完成イメージを見る' }).click();
  await expect(page.getByText('2件の判定が完了しました。', { exact: true })).toBeVisible();
  await expect(numberCard(page, '001').getByText('確認状態 — 要修正')).toBeVisible();
  await numberCard(page, '001').getByRole('link', { name: 'この画像を調整' }).click();
  await openPanel(page, '詳しい数値を見る');
  await expect(main(page).getByText('倍率 1.05倍', { exact: false })).toBeVisible();
});

imageTest('約17MBの2400px画像を選択・登録し、番号別の判定と提出寸法を確認', async ({ profile: { page, path } }) => {
  await makeSet(page);
  await loose(page);
  const buffer = testPng({ width: 2400, height: 2400, large: true });
  expect(buffer.byteLength).toBeGreaterThan(17_000_000);
  const filename = join(path, '001.png');
  await writeFile(filename, buffer);
  await page.getByLabel('バラ画像を選ぶ（複数可）').setInputFiles(filename);
  await expect(main(page).getByText(/1\/1枚目を確認中|1件の読み込みが完了しました/)).toBeVisible();
  await expect(main(page).getByText('1件の読み込みが完了しました。')).toBeVisible({ timeout: 25000 });
  await page.getByRole('button', { name: '割り当てた画像を登録する' }).click();
  await expect(main(page).getByText('1件を登録しました。', { exact: false })).toBeVisible({ timeout: 10000 });
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  await expect(main(page).getByText('1件の判定が完了しました。')).toBeVisible({ timeout: 25000 });
  await numberCard(page, '001').getByRole('link', { name: 'この画像を調整' }).click();
  await openPanel(page, '詳しい数値を見る');
  await expect(main(page).getByText('提出枠 370×320px', { exact: false })).toBeVisible({ timeout: 25000 });
  const alpha = await page.getByAltText('提出画像のプレビュー').evaluate(async image => {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const border = context.getImageData(0, 0, canvas.width, 10).data;
    return [image.naturalWidth, image.naturalHeight, border.every((value, index) => index % 4 !== 3 || !value)];
  });
  expect(alpha).toEqual([370, 320, true]);
});

imageTest('他タブのロック解除で自動再開し、完了メッセージを閉じる', async ({ profile: { page, context } }) => {
  await makeSet(page);
  await expect(page.locator('#notice')).toBeVisible();
  await page.getByRole('button', { name: 'メッセージを閉じる' }).click();
  await expect(page.locator('#notice')).toBeHidden();
  const second = await context.newPage();
  await second.goto(page.url());
  await expect(second.getByText('別のタブで制作室が開いています。', { exact: false })).toBeVisible();
  await expect(second.getByRole('button', { name: 'このタブで開き直す' })).toBeVisible();
  await page.close();
  await expect(main(second).getByRole('heading', { name: '検証作品', exact: true })).toBeVisible({ timeout: 4000 });
});

imageTest('新シリーズの相談から40件を作成し、シートを1枚ずつ登録して編集する', async ({ profile: { page } }) => {
  imageTest.setTimeout(120000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.copied = value; } } });
  });
  await page.goto('./');
  await page.getByRole('link', { name: 'スタンプを作る' }).click();
  await openPanel(page, 'ChatGPTで相談して決める');
  await expect(page.getByLabel('シリーズ名', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: '相談文をコピーする' }).click();
  await expect.poll(() => page.evaluate(() => window.copied)).toMatch(/①企画の方向[\s\S]*②シリーズの決めごと[\s\S]*③各番号の個別設計[\s\S]*ではJSONで出しますか/);
  const data = JSON.parse(await readFile(new URL('./fixtures/sticker-8.json', import.meta.url), 'utf8'));
  data.set.count = 40;
  data.emojis = Array.from({ length: 40 }, (_, i) => ({ ...data.emojis[i % 8], number: String(i + 1).padStart(3, '0') }));
  delete data.series.name;
  const answer = page.getByLabel('相談の答えを貼り付ける');
  await expect(answer).toBeVisible();
  await answer.fill(JSON.stringify(data));
  await page.getByLabel('シリーズ名', { exact: true }).fill('相談で追加した名前');
  await page.getByRole('button', { name: 'シリーズを作成する' }).click();
  await expect(page.getByText('個別設計 40/40')).toBeVisible();
  data.series.name = '相談で追加した名前';
  const workUrl = page.url();
  await production(page);
  await page.getByLabel('今回作る個数').selectOption('all');
  await expect(page.getByLabel('指示文の全文')).toHaveCount(5);
  await expect(page.getByRole('heading', { name: 'シート5（033〜040）' })).toBeVisible();
  await page.getByRole('link', { name: 'シート1を取り込む', exact: true }).click();
  await page.getByLabel('シート画像を選ぶ').setInputFiles(file('sheet.png', testPng({ cols: 4, rows: 2 })));
  await page.getByRole('button', { name: 'この配置で画像を登録する' }).click();
  await expect(page.getByText(/未登録の対象 — 009、010/)).toBeVisible();
  await page.getByRole('link', { name: 'シート2（009〜016）の取り込みへ進む' }).click();
  await expect(page.getByText('割り当てる番号 — 009、010、011、012、013、014、015、016')).toBeVisible();
  await page.goto(workUrl);
  await expect(page.getByText('画像 8/40・OK 0/40')).toBeVisible();
  await page.getByRole('link', { name: '画像一覧を開く' }).click();
  await expect(page.getByText('8件の判定が完了しました。')).toBeVisible();
  const first = numberCard(page, '001');
  await first.getByRole('button', { name: 'OKにする', exact: true }).click();
  await first.getByRole('link', { name: 'この画像を調整' }).click();
  await expect(page.getByAltText('提出画像のプレビュー')).toHaveAttribute('src', /^blob:/);
  await page.getByRole('button', { name: '元のシートから切り出し直す' }).click();
  const recrop = page.getByRole('dialog', { name: '元のシートから切り出し直す' });
  await expect(recrop.getByText(/範囲 96×96px/)).toBeVisible();
  await recrop.getByRole('button', { name: '枠を広げる' }).click();
  await recrop.getByRole('button', { name: 'この範囲で登録' }).click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画切り出し 0, 0 \/ 112×112px/)).toBeVisible();
  await expect(page.getByText('確認状態 — 未確認')).toBeVisible();
  await page.getByRole('button', { name: '不要な映り込みを消す' }).click();
  const tool = page.getByRole('dialog', { name: '不要な映り込みを消す' });
  const canvas = tool.locator('canvas');
  await expect.poll(() => canvas.evaluate(node => node.width)).toBe(112);
  const size = await canvas.boundingBox();
  async function stroke(x, y) {
    await canvas.click({ position: { x: size.width * x, y: size.height * y } });
  }
  await stroke(.36, .31);
  await stroke(.59, .58);
  await tool.getByRole('button', { name: '元に戻す' }).click();
  await tool.getByRole('button', { name: 'やり直す' }).click();
  await tool.getByLabel('ブラシの操作').selectOption('restore');
  await stroke(.36, .31);
  await expect.poll(() => canvas.evaluate(node => [[.36,.31],[.59,.58]].map(([x,y]) =>
    node.getContext('2d').getImageData(Math.floor(x * node.width), Math.floor(y * node.height), 1, 1).data[3]))).toEqual([255, 0]);
  await tool.getByRole('button', { name: '消しゴムを閉じる' }).click();
  await tool.getByRole('button', { name: '保存して閉じる' }).click();
  await expect(tool).toBeHidden();
  await expect(page.getByText('提出画像のプレビューを更新しました。')).toBeVisible();
  await page.getByLabel('移動の刻み').selectOption('16');
  await page.getByRole('button', { name: '右に移動' }).click();
  await page.getByRole('button', { name: '次へ（002）' }).click();
  await expect(page.getByRole('heading', { name: '002 の画像を調整' })).toBeVisible();
  await page.getByRole('link', { name: '画像確認に戻る' }).click();
  await expect(page.getByText('8件の判定が完了しました。')).toBeVisible();
  await page.getByRole('button', { name: '未調整の画像を一括拡大する' }).click();
  const enlargement = page.getByRole('dialog', { name: '一括拡大のプレビュー' });
  await expect(enlargement.getByText('7件に拡大を適用できます。')).toBeVisible();
  await expect(enlargement.getByText('調整済み・対象外')).toBeVisible();
  await enlargement.getByRole('button', { name: 'キャンセル' }).click();
  await page.getByRole('button', { name: '未調整の画像を一括拡大する' }).click();
  await enlargement.getByRole('button', { name: 'プレビューの内容で一括拡大する' }).click();
  await expect(page.getByText('7件を拡大し、未確認に戻しました。')).toBeVisible();
  await expect(page.getByText('7件の判定が完了しました。')).toBeVisible();
  await first.getByRole('button', { name: '要修正にする', exact: true }).click();
  await page.getByLabel('要修正のみ表示').check();
  await expect(page.locator('.review-grid > .card')).toHaveCount(1);
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await page.getByRole('link', { name: '続きから再開（002）' }).click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/倍率 1\.10倍/)).toBeVisible();
  await page.getByLabel('要修正メモ（任意）').fill('旧構図を修正');
  await page.getByRole('button', { name: 'この画像を要修正にする' }).click();
  await expect(page.getByText('002 を要修正にしました。')).toBeVisible();
  await openPanel(page, '個別設計を見直す');
  await expect(page.getByLabel('相談文の全文')).toHaveValue(/旧構図を修正/);
  await page.getByRole('link', { name: 'この番号の更新JSONを取り込む' }).click();
  await page.getByLabel('設計JSONの貼り付け').fill(JSON.stringify({
    ...data, series: { ...data.series, style: '変更してはいけない値' },
    emojis: [{ ...data.emojis[1], composition: '新しい構図' }]
  }));
  await page.getByRole('button', { name: '内容を確認', exact: true }).click();
  await expect(page.getByText('シリーズの決めごとの差分')).toHaveCount(0);
  await page.getByRole('button', { name: 'この内容で一括更新' }).click();
  await expect(page.getByText(/端末に保存しました。/)).toBeVisible();
  await page.getByRole('link', { name: '画像調整に戻る' }).click();
  await expect(page.getByLabel('要修正メモ（任意）')).toHaveValue('');
  await expect(page.getByText('確認状態 — 要修正')).toBeVisible();
});

imageTest('余白からずれた境界を検出し、8・16・24セルの初期配置を実測する', async ({ profile: { page } }) => {
  imageTest.setTimeout(90000);
  await page.goto('./');
  const samples = [[2,1,shiftedSheet()], [2,1,shiftedSheet({ touches: true })],
    ...[2,4,6].map(rows => [4,rows,testPng({ cols: 4, rows })])];
  const reports = await page.evaluate(async samples => {
    const { processImage } = await import('./js/image-render.mjs');
    const reports = [];
    for (const [cols, rows, bytes] of samples) {
      const { cells } = await processImage({
        blob: new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
        type: 'sticker', settings: { scale: 1, x: 0, y: 0, transparent: true, threshold: 242 }, layout: { cols, rows }
      });
      reports.push(cells.map(({crop, frame, result}) => ({
        crop, boundary: result.boundary, margins: result.margins,
        center: [frame.x + frame.w / 2 - frame.width / 2, frame.y + frame.h / 2 - frame.height / 2],
        fittedScale: frame.scale
      })));
    }
    return reports;
  }, samples.map(([cols, rows, bytes]) => [cols, rows, [...bytes]]));
  expect(reports[0][0].crop.w).toBe(126);
  expect(reports[0][1].crop.x).toBe(126);
  expect(reports[0].map(row => row.boundary)).toEqual([false,false]);
  expect(reports[1][0].boundary).toBe(true);
  const metrics = reports.slice(2).map(cells => ({
    count: cells.length, margins: cells[0].margins, center: cells[0].center,
    fittedScale: cells[0].fittedScale
  }));
  console.log('シート初期配置の実測', JSON.stringify(metrics));
  for (const { count, ...observed } of metrics) {
    expect(observed.margins).toEqual(metrics[0].margins);
    expect(observed.center).toEqual([0,0]);
    expect(observed.fittedScale).toBe(metrics[0].fittedScale);
    expect(count).toBeGreaterThanOrEqual(8);
  }
});

imageTest('調整中の固定プレビュー、ドラッグの保存、位置リセットと共通の取り消し', async ({ browserName, profile: { page, context } }) => {
  imageTest.setTimeout(90000);
  await makeSet(page, false, '絵文字');
  await loose(page);
  await page.getByLabel('バラ画像を選ぶ（複数可）').setInputFiles([
    file('001.png', testPng()), file('002.png', testPng({ width: 100 }))
  ]);
  await page.getByRole('button', { name: '割り当てた画像を登録する' }).click();
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  await expect(main(page).getByText('2件の判定が完了しました。')).toBeVisible();
  await expect(page.getByText('OK 0件／要修正 0件／未確認 2件')).toBeVisible();
  const first = numberCard(page, '001');
  await first.getByRole('button', { name: 'OKにする', exact: true }).click();
  await expect(page.getByText('OK 1件／要修正 0件／未確認 1件')).toBeVisible();
  await numberCard(page, '002').getByRole('button', { name: '要修正にする', exact: true }).click();
  await expect(page.getByText('OK 1件／要修正 1件／未確認 0件')).toBeVisible();
  await first.getByRole('link', { name: 'この画像を調整' }).click();

  const reset = page.getByRole('button', { name: '最初の位置に戻す' });
  const adjustUndo = page.locator('section').filter({ has: page.getByRole('heading', { name: '提出画像の位置と大きさ' }) }).getByRole('button', { name: '一つ戻る', exact: true });
  const plane = page.locator('.image-gesture-plane');
  const image = page.getByAltText('提出画像のプレビュー');
  const preview = page.locator('.image-adjust-preview');
  const motion = page.locator('.image-motion');
  await expect(reset).toBeDisabled();
  await expect(adjustUndo).toBeDisabled();
  await expect(page.getByLabel('表示サイズ')).toHaveValue('small');
  await page.getByLabel('表示サイズ').selectOption('real');
  await expect.poll(() => plane.evaluate(node => node.clientWidth)).toBe(180);
  await page.getByLabel('表示サイズ').selectOption('small');
  await page.getByLabel('プレビュー背景').selectOption('chat');
  await expect(plane).toHaveClass(/image-chat/);
  await expect(image).toHaveAttribute('src', /^blob:/);
  await saved(page);
  await page.evaluate(() => {
    // The app begins exactly one write on release and none during pointer moves.
    const transaction = IDBDatabase.prototype.transaction;
    window.adjustWrites = 0;
    IDBDatabase.prototype.transaction = function(stores, mode) {
      if (mode === 'readwrite') window.adjustWrites++;
      return transaction.apply(this, arguments);
    };
  });

  const up = page.getByRole('button', { name: '上に移動' });
  await up.evaluate(node => node.scrollIntoView({ block: 'center' }));
  async function visibleTogether(control) {
    const buttonBox = await control.boundingBox();
    const previewBox = await preview.boundingBox();
    expect(previewBox.y).toBeGreaterThanOrEqual(0);
    expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(buttonBox.y + 1);
    expect(buttonBox.y + buttonBox.height).toBeLessThan(page.viewportSize().height);
  }
  await visibleTogether(up);
  const pngBefore = await image.getAttribute('src');
  const bounds = await plane.boundingBox();
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12, y, { steps: 4 });
  await expect(motion).toBeVisible();
  await expect(image).toHaveAttribute('src', pngBefore);
  expect(await page.evaluate(() => window.adjustWrites)).toBe(0);
  await page.mouse.up();
  await expect(motion).toBeHidden();
  await expect(image).not.toHaveAttribute('src', pngBefore);
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画換算 X 10\.83px \/ Y 0px/)).toBeVisible();
  await saved(page);
  expect(await page.evaluate(() => window.adjustWrites)).toBe(1);
  await up.click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画換算 X 10\.83px \/ Y -4px/)).toBeVisible();
  await adjustUndo.click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画換算 X 10\.83px \/ Y 0px/)).toBeVisible();
  if (browserName === 'chromium') {
    await saved(page);
    const cdp = await context.newCDPSession(page);
    const bounds = await plane.boundingBox();
    const cx = Math.round(bounds.x + bounds.width / 2), cy = Math.round(bounds.y + bounds.height / 2);
    const points = offset => [{ x: cx - offset, y: cy, id: 1 }, { x: cx + offset, y: cy, id: 2 }];
    const writes = await page.evaluate(() => window.adjustWrites);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(10) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(15) });
    await expect(motion).toBeVisible();
    await expect.poll(() => motion.locator('img').evaluate(node => node.style.transform)).toContain('scale(1.5)');
    expect(await page.evaluate(() => window.adjustWrites)).toBe(writes);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await openPanel(page, '詳しい数値を見る');
    await expect(page.getByText(/倍率 1\.50倍/)).toBeVisible();
    await expect(motion).toBeHidden();
    await saved(page);
    expect(await page.evaluate(() => window.adjustWrites)).toBe(writes + 1);
    await adjustUndo.click();
    await openPanel(page, '詳しい数値を見る');
    await expect(page.getByText(/倍率 1\.00倍/)).toBeVisible();
    await cdp.detach();
  }
  await page.getByRole('button', { name: '倍率を上げる' }).click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/倍率 1\.05倍/)).toBeVisible();
  await reset.click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/倍率 1\.00倍.*原画換算 X 0px \/ Y 0px/)).toBeVisible();
  await expect(page.getByText('確認状態 — 未確認')).toBeVisible();
  await expect(reset).toBeDisabled();

  const crop = page.locator('details').filter({ has: page.getByText('原画の切り出し枠を調整', { exact: true }) });
  await crop.locator('summary').click();
  const shrink = crop.getByRole('button', { name: '枠を狭める' });
  await shrink.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await visibleTogether(shrink);
  await shrink.click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画切り出し 4, 4 \/ 88×88px/)).toBeVisible();
  const grow = page.getByRole('button', { name: '倍率を上げる' });
  for (let index = 0; index < 3; index++) await grow.click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/倍率 1\.15倍/)).toBeVisible();
  for (let index = 0; index < 3; index++) await adjustUndo.click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/倍率 1\.00倍.*原画切り出し 4, 4/)).toBeVisible();
  const redo = page.getByRole('button', { name: '一つ進む' });
  await redo.click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/倍率 1\.05倍.*原画切り出し 4, 4/)).toBeVisible();
  await reset.click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画切り出し 4, 4 \/ 88×88px/)).toBeVisible();
  await expect(redo).toBeDisabled();
  const confirmation = page.waitForEvent('dialog');
  const resetAll = page.getByRole('button', { name: '元の状態に戻す', exact: true }).click();
  const dialog = await confirmation;
  expect(dialog.message()).toMatch(/位置・倍率・切り出し枠・消しゴム/);
  await dialog.dismiss();
  await resetAll;
  await expect(page.getByText(/原画切り出し 4, 4/)).toBeVisible();
  await crop.getByRole('button', { name: '切り出し枠を取込時に戻す' }).click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画切り出し 0, 0 \/ 96×96px/)).toBeVisible();
  await saved(page);
  await page.reload();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/倍率 1\.00倍.*原画換算 X 0px \/ Y 0px/)).toBeVisible();
});

imageTest('提出枠と10pxガイドを見分けられ、透明な外側を除いて移動限界と警告を表示する', async ({ profile: { page } }) => {
  imageTest.setTimeout(90000);
  await makeSet(page);
  await loose(page);
  const padded = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 120;
    const context = canvas.getContext('2d');
    context.fillStyle = '#1279ac';
    context.fillRect(60, 38, 24, 20);
    context.fillStyle = 'rgba(0,0,0,.2)';
    context.fillRect(65, 104, 18, 12);
    return canvas.toDataURL().split(',')[1];
  });
  await page.getByLabel('バラ画像を選ぶ（複数可）').setInputFiles(file('001.png', Buffer.from(padded, 'base64')));
  await page.getByRole('button', { name: '割り当てた画像を登録する' }).click();
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  await expect(page.getByText('1件の判定が完了しました。', { exact: true })).toBeVisible();
  await numberCard(page, '001').getByRole('link', { name: 'この画像を調整' }).click();
  const preview = page.locator('.image-adjust-preview');
  const plane = preview.locator('.image-gesture-plane');
  const size = page.getByLabel('表示サイズ');
  await expect(preview.locator('figcaption')).toHaveCount(0);
  await expect(plane).toHaveClass(/image-checker/);
  await expect(preview.locator('.image-preview')).not.toHaveClass(/image-checker/);
  await expect(plane).toHaveCSS('outline-style', 'solid');
  await expect(plane.locator('.image-margin-guide .dark')).toHaveCSS('stroke', 'rgb(24, 42, 38)');
  const guide = plane.locator('.image-margin-guide .dark');
  const initialGuide = await guide.evaluate(node => Array.from(node.attributes, entry => entry.value));
  for (const background of ['white', 'black', 'chat', 'checker']) {
    await page.getByLabel('プレビュー背景').selectOption(background);
    await expect(guide).toHaveCSS('stroke-width', '2px');
    await expect(guide).toHaveCSS('stroke', 'rgb(24, 42, 38)');
    await expect(plane.locator('.image-margin-guide .light')).toHaveCSS('stroke', 'rgb(255, 255, 255)');
  }
  await size.selectOption('real');
  await expect.poll(() => plane.evaluate(node => {
    const surface = node.parentElement;
    const area = surface.getBoundingClientRect();
    const frame = node.getBoundingClientRect();
    const guide = node.querySelector('.image-margin-guide .dark').getBoundingClientRect();
    return frame.left > area.left && frame.right < area.right && frame.top > area.top && frame.bottom < area.bottom
      && frame.width < 370 && guide.left > frame.left && guide.right < frame.right
      && guide.top > frame.top && guide.bottom < frame.bottom && surface.scrollWidth === surface.clientWidth;
  })).toBe(true);
  const fullWidth = (await plane.boundingBox()).width;
  await size.selectOption('small');
  expect((await plane.boundingBox()).width).toBeLessThan(fullWidth);

  await openPanel(page, '白背景の透過設定');
  await page.getByLabel('白背景を透過する').uncheck();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/サイズ .*×225\.75px.*原画切り出し 0, 0 \/ 160×120px/)).toBeVisible();
  await page.getByLabel('移動の刻み').selectOption('16');
  const left = page.getByRole('button', { name: '左に移動', exact: true });
  const metrics = page.getByText(/原画換算 X .*160×120px/);
  const edge = preview.getByText(/絵が10pxの余白ガイド/);
  await page.getByRole('checkbox', { name: '動かせる範囲の目安を表示する' }).check();
  const visible = plane.locator('.visible-image-bounds');
  const initial = await metrics.innerText();
  for (const side of ['下','上','左','右']) {
    await page.getByRole('button', { name: side + '端に寄せる', exact: true }).click();
    await expect(edge).toBeHidden();
    const target = { 下: 'bottom', 上: 'top', 左: 'left', 右: 'right' }[side];
    await expect.poll(async () => {
      const box = await visible.evaluate(node => node.getBoundingClientRect().toJSON());
      const line = await guide.evaluate(node => node.getBoundingClientRect().toJSON());
      return Math.abs(box[target] - line[target]);
    }).toBeLessThan(1.1);
    await page.locator('section').filter({ has: page.getByRole('heading', { name: '提出画像の位置と大きさ' }) })
      .getByRole('button', { name: '一つ戻る', exact: true }).click();
    await expect(metrics).toHaveText(initial);
  }
  await page.getByLabel('端寄せの基準').selectOption('frame');
  await page.getByRole('button', { name: '左端に寄せる', exact: true }).click();
  const pastGuide = preview.getByText(/絵が10pxの余白ガイドを超えています/);
  await expect(pastGuide).toBeVisible();
  await expect(preview.getByText(/提出画像の端に絵が触れています/)).toBeVisible();
  expect(await guide.evaluate(node => Array.from(node.attributes, entry => entry.value))).toEqual(initialGuide);
  const firstVisibleX = await page.getByAltText('提出画像のプレビュー').evaluate(image => {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return data.reduce((left, alpha, index) => index % 4 === 3 && alpha > 0
      ? Math.min(left, Math.floor(index / 4) % canvas.width) : left, canvas.width);
  });
  expect(firstVisibleX).toBe(0);
  const limit = await metrics.innerText();
  for (let i = 0; i < 3; i++) await left.click();
  await expect(metrics).toHaveText(limit);
  await expect(page.getByText(/提出枠の限界です/)).toBeVisible();
  const right = page.getByRole('button', { name: '右に移動' });
  await right.click();
  await expect(pastGuide).toBeHidden();
  await expect(metrics).not.toHaveText(limit);
  await page.getByRole('button', { name: '最初の位置に戻す' }).click();

  await size.selectOption('real');
  await openPanel(page, '詳しい数値を見る');
  await expect(metrics).toContainText('原画換算 X 0px / Y 0px');
  await right.evaluate(node => node.scrollIntoView({ block: 'center' }));
  const bounds = await plane.boundingBox();
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 4 });
  await page.mouse.up();
  const expected = Math.round(20 / (bounds.width / 370 * 2.1875) * 100) / 100;
  // Origins may be quantized to whole CSS pixels by the browser's pointer implementation.
  const rawX = async () => Number((await metrics.innerText()).match(/原画換算 X ([\d.-]+)/)[1]);
  await expect.poll(rawX).toBeGreaterThan(0);
  const dragged = await rawX();
  expect(Math.abs(dragged - expected)).toBeLessThan(.6);
  await right.click();
  await expect.poll(rawX).toBeCloseTo(dragged + 16, 1);

  await openPanel(page, '原画の切り出し枠を調整');
  await expect(page.getByText(/隣の絵が少し入ったとき/)).toBeVisible();
  await expect(page.getByText(/シートから大きく切り直すとき/)).toBeVisible();
  await page.getByRole('button', { name: '下端を上げる', exact: true }).click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画切り出し 0, 0 \/ 160×116px/)).toBeVisible();
  await page.getByRole('button', { name: 'この画像をOKにする', exact: true }).click();
  await expect(page.getByText('確認状態 — OK', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '下端を上げる', exact: true }).click();
  await expect(page.getByText(/絵が切り出しの境界（下）に触れています/)).toHaveCount(0);
  await page.getByRole('button', { name: 'この画像をOKにする', exact: true }).click();

});

imageTest('文字入れ用に5枚だけ4倍で保存し、単体PNGの提出サイズと配置を比較して戻す', async ({ profile: { page } }) => {
  imageTest.setTimeout(90000);
  await page.goto('./');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles(new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url).pathname);
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await page.evaluate(() => {
    window.originalWorker = window.Worker;
    window.Worker = class {
      postMessage() {}
      terminate() {}
    };
  });
  await page.getByRole('link', { name: '文字入れ用の画像を保存する' }).click();
  await expect(page.getByText('8/8枚のサムネイルを表示しました。', { exact: true })).toBeVisible();
  await expect(page.locator('.lettering-crop img:not([hidden])')).toHaveCount(8);
  await expect(page.getByRole('option', { name: /提出サイズの4倍・1480×1280px/ })).toHaveCount(1);
  await expect(page.getByText(/そのまま提出する画像が必要なら提出サイズ/)).toBeVisible();
  await page.evaluate(() => { window.Worker = window.originalWorker; });

  await expect(page.getByLabel('書き出しサイズ')).toHaveValue('4');
  await page.getByRole('button', { name: '全部選ぶ' }).click();
  await expect(page.getByLabel('008 を選ぶ')).toBeChecked();
  await page.getByRole('button', { name: '選択を外す' }).click();
  await expect(page.getByLabel('008 を選ぶ')).not.toBeChecked();
  for (const n of ['001', '002', '004', '006', '008']) await page.getByLabel(n + ' を選ぶ').check();
  await page.getByRole('button', { name: '選んだ画像の保存を準備する' }).click();
  async function download() {
    const received = page.waitForEvent('download');
    await page.getByRole('link', { name: /を端末に保存する$/ }).click();
    return readFile(await (await received).path());
  }
  const archive = await JSZip.loadAsync(await download());
  expect(Object.keys(archive.files)).toEqual(['01.png','02.png','04.png','06.png','08.png']);
  const large = await archive.file('01.png').async('nodebuffer');
  expect([large.readUInt32BE(16), large.readUInt32BE(20)]).toEqual([1480,1280]);
  await page.getByRole('link', { name: '元の画面へ戻る' }).click();
  await numberCard(page, '001').getByRole('link', { name: 'この画像を調整' }).click();
  await expect(page.getByAltText('提出画像のプレビュー')).toHaveAttribute('src', /^blob:/);
  const preview = await page.getByAltText('提出画像のプレビュー').evaluate(async img =>
    Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())));
  await page.getByRole('link', { name: 'この画像を保存する' }).click();
  await page.getByLabel('書き出しサイズ').selectOption('1');
  await page.getByRole('button', { name: 'この画像を保存する' }).click();
  const small = await download();
  expect(small.equals(Buffer.from(preview))).toBe(true);
  const bounds = async (bytes) => page.evaluate(async input => {
    const image = new Image();
    const url = URL.createObjectURL(new Blob([new Uint8Array(input)], { type: 'image/png' }));
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 370;
    canvas.height = 320;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, 370, 320);
    URL.revokeObjectURL(url);
    const data = context.getImageData(0, 0, 370, 320).data;
    let left = 370, right = 0, top = 320, bottom = 0, clear = false;
    for (let y = 0; y < 320; y++) for (let x = 0; x < 370; x++) {
      const alpha = data[4 * (y * 370 + x) + 3];
      if (!alpha) clear = true;
      if (alpha < 128) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return { rect: [left, right, top, bottom], clear };
  }, [...bytes]);
  const expected = await bounds(small);
  expect(expected.clear).toBe(true);
  const scaled = await bounds(large);
  expect(scaled.clear).toBe(true);
  expect(scaled.rect.every((value, index) => Math.abs(value - expected.rect[index]) <= 1)).toBe(true);
  await page.getByRole('link', { name: 'バラ画像を取り込む' }).click();
  await expect(page.getByLabel(/文字入れ済み画像の配置を維持する/)).toBeChecked();
  await page.getByLabel('バラ画像を選ぶ（複数可）').setInputFiles(file('01.png', large));
  await page.getByRole('button', { name: '割り当てた画像を登録する' }).click();
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  await expect(page.getByText(/件の判定が完了しました。/)).toBeVisible();
  await numberCard(page, '001').getByRole('link', { name: 'この画像を調整' }).click();
  await expect(page.getByText('確認状態 — 未確認')).toBeVisible();
  await expect(page.getByAltText('提出画像のプレビュー')).toHaveAttribute('src', /^blob:/);
  const returned = await page.getByAltText('提出画像のプレビュー').evaluate(async img =>
    Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())));
  expect((await bounds(returned)).rect.every((value, index) => Math.abs(value - expected.rect[index]) <= 1)).toBe(true);
});

imageTest('背景ムラの境界警告、推定値と作品内のしきい値継承、調整後サムネイル', async ({ profile: { page } }) => {
  imageTest.setTimeout(90000);
  const workUrl = await makeSet(page);
  await loose(page);
  const makeImage = async (kind) => Buffer.from(await page.evaluate(kind => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 100;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ebebeb';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = '#d5d5d5';
    ctx.fillRect(6, 0, kind === 'threshold' ? 22 : 1, 1);
    ctx.fillStyle = '#164f96';
    ctx.fillRect(25, kind === 'cut' ? 0 : 35, 35, 35);
    return canvas.toDataURL().split(',')[1];
  }, kind), 'base64');
  const files = [file('001.png', await makeImage('noise')), file('002.png', await makeImage('threshold')), file('003.png', await makeImage('cut'))];
  const register = async files => {
    await page.getByLabel('バラ画像を選ぶ（複数可）').setInputFiles(files);
    await page.getByRole('button', { name: '割り当てた画像を登録する' }).click();
  };
  await register(files);
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  const warning = /絵が切り出しの境界（上）に触れています/;
  await expect(page.getByText('3件の判定が完了しました。', {exact:true})).toBeVisible();
  await expect(numberCard(page,'001').getByText(warning)).toHaveCount(0);
  await expect(numberCard(page,'003').getByText(warning)).toBeVisible();
  await numberCard(page,'002').getByRole('link', {name:'この画像を調整'}).click();
  await expect(page.locator('.image-adjust-workspace').getByText(warning)).toBeVisible();
  await openPanel(page, '白背景の透過設定');
  await expect(page.getByRole('button', { name: /背景から推定したしきい値/ })).toBeVisible();
  const threshold = page.getByLabel('白を消すしきい値（128〜255）');
  await threshold.fill('210');
  await threshold.blur();
  await expect(page.locator('.image-adjust-workspace').getByText(warning)).toHaveCount(0);
  await page.getByRole('button', {name:'右に移動',exact:true}).click();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画換算 X 4px/)).toBeVisible();
  const pixels = async image => image.evaluate(async img => {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', rgba)));
  });
  const adjusted = await pixels(page.getByAltText('提出画像のプレビュー'));
  await page.goto(workUrl);
  await page.getByRole('link', {name:'文字入れ用の画像を保存する',exact:true}).click();
  await expect(page.getByText('3/3枚のサムネイルを表示しました。', {exact:true})).toBeVisible();
  const second = page.locator('.lettering-grid label').filter({ has: page.getByLabel('002 を選ぶ') }).locator('img');
  expect(await pixels(second)).toEqual(adjusted);
  await page.goto(workUrl);
  await loose(page);
  await register(file('004.png', await makeImage('noise')));
  await page.getByRole('link', { name: '登録画像を調整・確認する' }).click();
  await expect(page.getByText('4件の判定が完了しました。', { exact: true })).toBeVisible();
  await numberCard(page,'004').getByRole('link', {name:'この画像を調整'}).click();
  await openPanel(page, '白背景の透過設定');
  await expect(threshold).toHaveValue('210');
  await page.getByRole('button', {name:'透過を初期値でやり直す',exact:true}).click();
  await expect(threshold).toHaveValue('242');
});

const textGroup = (page, name) => page.getByRole('group', { name: '文字入れの操作グループ' })
  .getByRole('button', { name, exact: true }).click();

imageTest('edits layered text and renders the same lettering preview and export', async ({ profile: { page } }) => {
  await page.goto('./');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles('test/fixtures/phase-4-sticker-8.zip');
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await page.getByRole('link', { name: '画像一覧を開く', exact: true }).click();
  await expect(page.getByText('8件の判定が完了しました。', { exact: true })).toBeVisible();
  await numberCard(page, '001').getByRole('link', { name: 'この画像を調整' }).click();
  const editorUrl = page.url();
  await page.getByRole('tab', { name: '文字入れ' }).click();
  await page.getByRole('button', { name: '文字パーツを追加する', exact: true }).click();
  const input = page.getByLabel('パーツの文字（入力を確定すると保存）');
  await input.fill('ありがとう\nABC');
  await input.blur();
  await page.getByRole('combobox', { name: 'フォント', exact: true }).selectOption('dela');
  await textGroup(page, '色とフチ');
  await page.getByLabel('文字色コード').fill('#FF00FF');
  await page.getByLabel('文字色コード').blur();
  await textGroup(page, '文字');
  await page.getByRole('button', { name: '複製', exact: true }).click();
  await page.getByLabel('書く方向').selectOption('vertical');
  await expect(page.locator('.text-part-box')).toBeVisible();
  await textGroup(page, 'プリセット');
  await page.getByLabel('プリセット名').fill('定番');
  await page.getByRole('button', { name: 'この書式をプリセットに保存する' }).click();
  await saved(page);
  await page.goto(editorUrl);
  await page.getByRole('tab', { name: '文字入れ' }).click();
  await page.getByRole('button', { name: /^2 ありがとう/ }).click();
  await expect(page.getByLabel('書く方向')).toHaveValue('vertical');
  await expect(page.getByRole('combobox', { name: '使うプリセット' }).locator('option')).toHaveText('定番');
  const image = page.getByAltText('提出画像のプレビュー');
  const measure = (async img => {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0, left = canvas.width, top = canvas.height, right = 0, bottom = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] <= 245 || pixels[i + 1] >= 10 || pixels[i + 2] <= 245 || pixels[i + 3] !== 255) continue;
      const x = (i / 4) % canvas.width, y = Math.floor(i / 4 / canvas.width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      count++;
    }
    return { count, width: canvas.width, height: canvas.height, bounds: [left, top, right, bottom] };
  });
  await expect(image).toHaveAttribute('src', /^blob:/, { timeout: 20000 });
  await expect.poll(async () => (await image.evaluate(measure)).count).toBeGreaterThan(100);
  const preview = await image.evaluate(measure);
  await page.getByRole('link', { name: 'この画像を保存する', exact: true }).click();
  await page.getByRole('button', { name: 'この画像を保存する', exact: true }).click();
  const output = page.getByRole('link', { name: '01.png を端末に保存する' });
  const url = await output.getAttribute('href');
  const exported = await page.evaluate(async ({ url, source }) => {
    const img = new Image();
    img.src = url;
    return (0, eval)(source)(img);
  }, { url, source: measure.toString() });
  expect([exported.width, exported.height]).toEqual([1480, 1280]);
  // Hinting and antialiasing can move the fully opaque edge by two submission pixels.
  exported.bounds.forEach((bound, index) => expect(Math.abs(bound / 4 - preview.bounds[index])).toBeLessThanOrEqual(2));
});

base('retries lettering on the main thread when Worker font registration is unavailable', async ({ page }) => {
  await page.goto('./');
  const actual = await page.evaluate(async () => {
    const { imageProcessor } = await import('./js/image-client.mjs');
    const { createTextPart } = await import('./js/text-model.mjs');
    const { fonts } = await import('./js/text-fonts.mjs');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 180;
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const originalWorker = window.Worker;
    let attempts = 0;
    window.Worker = class {
      postMessage(data) {
        attempts += data.textFonts.filter(font => font.bytes instanceof ArrayBuffer).length;
        queueMicrotask(() => this.onmessage({ data: { unsupported: true } }));
      }
      terminate() {}
    };
    try {
      const part = { ...createTextPart(undefined, '文字'), x: 1, y: 1 };
      const input = { blob, type: 'sticker', settings: { scale: 1, x: 0, y: 0, transparent: false, threshold: 242, textParts: [part] } };
      const processed = await imageProcessor().run(input);
      const loaded = [...document.fonts].some(face => face.family === 'Studio-noto' && face.weight === '700' && face.status === 'loaded');
      return { attempts, canStartWorker: typeof OffscreenCanvas === 'function', loaded, missing: processed.fontWarnings,
        blank: processed.result.blank, margin: Math.min(...processed.result.margins), fontCount: fonts.length };
    } finally {
      window.Worker = originalWorker;
    }
  });
  expect(actual.loaded).toBe(true);
  expect(actual.missing).toEqual([]);
  expect(actual.blank).toBe(false);
  expect(actual.margin).toBeLessThan(10);
  if (actual.canStartWorker) expect(actual.attempts).toBe(2);
});

imageTest('switches adjustment targets, previews slider and drag changes, and keeps recent lettering styles', async ({ profile: { page }, browserName }) => {
  imageTest.setTimeout(75000);
  await page.goto('./');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  const source = await JSZip.loadAsync(await readFile('test/fixtures/phase-4-sticker-8.zip'));
  const manifest = JSON.parse(await source.file('design.json').async('string'));
  manifest.series.textPresets = Array.from({ length: 10 }, (_, index) => ({ id: crypto.randomUUID(), name: '書式' + index,
    fontId: 'dela', weight: 400, color: '#92BCDE', outline: { enabled: true, width: 1, color: '#173620' } }));
  manifest.work.designs[0].imageProduction.settings.textParts = [createTextPart(), createTextPart(), createTextPart(undefined, '残す')];
  source.file('design.json', JSON.stringify(manifest));
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles({
    name: 'lettering.zip', mimeType: 'application/zip', buffer: await source.generateAsync({ type: 'nodebuffer' })
  });
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await page.getByRole('link', { name: '画像一覧を開く', exact: true }).click();
  await expect(page.getByText('8件の判定が完了しました。', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '画像のチェックをやり直す', exact: true })).toBeVisible();
  await expect(page.getByText('チェックに失敗したときや、表示が古いときに押してください。')).toBeVisible();
  await numberCard(page, '001').getByRole('link', { name: 'この画像を調整' }).click();
  const textTab = page.getByRole('tab', { name: '文字入れ' });
  const imageTab = page.getByRole('tab', { name: '画像調整' });
  await textTab.click();
  const dock = page.locator('.image-adjust-dock');
  const groups = dock.getByRole('group', { name: '文字入れの操作グループ' });
  await expect(groups.getByRole('button')).toHaveCount(4);
  await expect(page.locator('.image-adjust-workspace')).toHaveCSS('position', 'fixed');
  await expect(groups).toHaveCSS('flex-wrap', 'nowrap');
  await expect(page.getByRole('button', { name: '右に移動', exact: true })).toBeHidden();
  const add = page.getByRole('button', { name: '文字パーツを追加する' });
  const input = page.getByLabel('パーツの文字（入力を確定すると保存）');
  const row = index => page.getByRole('button', { name: '文字パーツ ' + index + ' を削除', exact: true });
  const rows = page.locator('.text-part-row');
  const eraseDialogs = [];
  const rejectUnexpected = async dialog => { eraseDialogs.push(dialog.message()); await dialog.dismiss(); };
  page.on('dialog', rejectUnexpected);
  await add.click();
  await expect(rows).toHaveCount(3);
  await row(2).click();
  expect(eraseDialogs).toEqual(['文字パーツ 2「空の文字パーツ」を削除しますか？']);
  await expect(rows).toHaveCount(3);
  page.off('dialog', rejectUnexpected);
  page.once('dialog', dialog => dialog.accept());
  await row(2).click();
  page.on('dialog', rejectUnexpected);
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByRole('button', { name: /^1 （空の文字パーツ）/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('文字パーツを削除しました。')).toBeVisible();
  await add.click();
  await expect(input).toBeFocused();
  await expect(page.getByText('見本　あいう　アイウ　ABC', { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(2);
  await textGroup(page, '文字');
  await page.getByRole('button', { name: 'この書式で新しい文字を作る' }).click();
  await expect(rows).toHaveCount(2);
  await expect(input).toBeFocused();
  await expect(page.getByRole('combobox', { name: 'フォント', exact: true })).toHaveValue('dela');
  await row(2).click();
  expect(eraseDialogs.at(-1)).toBe('文字パーツ 2「残す」を削除しますか？');
  await expect(rows).toHaveCount(2);
  page.off('dialog', rejectUnexpected);
  page.once('dialog', dialog => dialog.accept());
  await row(2).click();
  await expect(rows).toHaveCount(1);
  page.once('dialog', dialog => dialog.accept());
  await row(1).click();
  await expect(input).toHaveCount(0);
  await add.click();
  await page.getByRole('combobox', { name: 'フォント', exact: true }).selectOption('noto');
  await input.fill('ちょっとまって、ほんと！？');
  await textGroup(page, '色とフチ');
  await expect(input).toBeHidden();
  await textGroup(page, '文字');
  await expect(input).toHaveValue('ちょっとまって、ほんと！？');
  await imageTab.click();
  await textTab.click();
  await expect(input).toHaveValue('ちょっとまって、ほんと！？');
  await expect(page.locator('.image-adjust-preview figcaption, .image-drag-hint')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: '太さ', exact: true })).toBeVisible();

  await textGroup(page, '文字');
  const presets = page.getByRole('combobox', { name: '使うプリセット' });
  await expect(presets.locator('option')).toHaveCount(10);
  await presets.selectOption({ label: '書式7' });
  await expect(page.getByRole('button', { name: '選んだ書式を適用する' })).toHaveCount(1);
  await page.getByRole('button', { name: '選んだ書式を適用する' }).click();
  await textGroup(page, '文字');
  await expect(page.getByRole('combobox', { name: '太さ', exact: true })).toHaveCount(0);
  await page.getByLabel('書く方向').selectOption('vertical');
  await textGroup(page, '色とフチ');
  await page.getByLabel('文字色コード').fill('#FF00FF');
  await page.getByLabel('文字色コード').blur();
  await expect(page.getByRole('button', { name: 'フチ色に #FF00FF を使う' })).toHaveCount(0);
  await page.getByLabel('フチ色コード').fill('#112299');
  await page.getByLabel('フチ色コード').blur();
  await expect(page.getByRole('button', { name: 'フチ色に #112299 を使う' })).toBeVisible();
  await expect(page.getByRole('button', { name: '文字色に #112299 を使う' })).toHaveCount(0);
  await saved(page);
  const preview = page.getByAltText('提出画像のプレビュー');
  const box = page.locator('.text-part-box');
  const live = page.locator('.text-live-preview');
  await expect(live).toBeHidden();
  await expect(box).toBeVisible();
  const oldSource = await preview.getAttribute('src');
  const getPosition = () => box.evaluate(node => node.style.left);
  const initialX = await getPosition();
  const rotate = page.getByRole('slider', { name: '文字の回転（度）' });
  for (const [label, min, max, step, value] of [
    ['フチの太さ（px）','0','10','0.1','1.5'], ['文字サイズ（px）','8','160','1','28'],
    ['文字間隔（px）','-10','40','0.5','1.5'], ['行間（倍率）','0.8','2.5','0.05','1.25']
  ]) {
    await textGroup(page, label.startsWith('フチ') ? '色とフチ' : '大きさと位置');
    const slider = page.getByRole('slider', { name: label });
    await expect(slider).toHaveAttribute('min', min);
    await expect(slider).toHaveAttribute('max', max);
    await expect(slider).toHaveAttribute('step', step);
    await slider.evaluate((node, target) => {
      node.value = target;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    await expect(slider).toHaveValue(value);
  }
  await expect(preview).not.toHaveAttribute('src', oldSource);
  await expect(live).toBeHidden();
  const initialSource = await preview.getAttribute('src');
  await expect(page.locator('.text-slider-header').filter({ hasText: '文字の回転（度）' })
    .getByRole('button', { name: '0度に戻す' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^文字を[上下左右]へ移動$/ })).toHaveCount(0);
  await rotate.evaluate(node => {
    node.value = '30';
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(live).toBeVisible();
  await expect(box).toHaveAttribute('style', /rotate\(30deg\)/);
  await expect(preview).toHaveAttribute('src', initialSource);
  await rotate.dispatchEvent('change');
  await expect(preview).not.toHaveAttribute('src', initialSource);
  await expect(live).toBeHidden();
  await saved(page);
  const collapse = dock.getByRole('button', { name: 'プレビューの操作欄を畳む' });
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  await collapse.click();
  const expand = dock.getByRole('button', { name: 'プレビューの操作欄を開く' });
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  await expect(dock.getByText('文字入れ・大きさと位置', { exact: true })).toBeVisible();
  await expect(textTab).toBeHidden();
  await expect(page.getByLabel('表示サイズ')).toBeHidden();
  const scroll = page.getByRole('region', { name: '画像の調整操作' });
  const dockTop = await dock.evaluate(node => node.getBoundingClientRect().top);
  const atBottom = () => scroll.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight <= 1);
  await scroll.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect.poll(atBottom).toBe(true);
  const area = await scroll.boundingBox();
  if (browserName === 'webkit') {
    await scroll.focus();
    await scroll.press('End');
    await scroll.press('PageDown');
    await scroll.evaluate(node => node.scrollBy(0, 1400));
  } else {
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.wheel(0, 1400);
    await page.mouse.wheel(0, 1400);
  }
  await expect.poll(atBottom).toBe(true);
  expect(await dock.evaluate(node => node.getBoundingClientRect().top)).toBe(dockTop);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const topContent = page.getByRole('heading', { name: '001 の画像を調整', exact: true });
  expect((await topContent.boundingBox()).y + (await topContent.boundingBox()).height).toBeLessThan(area.y);
  const plane = page.locator('.image-gesture-plane');
  await plane.scrollIntoViewIfNeeded();
  const frame = await plane.boundingBox();
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width / 2 + 20, frame.y + frame.height / 2 + 5, { steps: 4 });
  await expect(live).toBeVisible();
  await expect(page.locator('.image-motion')).toBeHidden();
  expect(await getPosition()).not.toBe(initialX);
  await page.mouse.up();
  await expect(live).toBeHidden();
  await saved(page);
  await page.getByRole('tabpanel', { name: '文字入れ' }).getByRole('button', { name: '一つ戻る' }).click();
  await expect.poll(getPosition).toBe(initialX);
  await expect(box).toHaveAttribute('style', /rotate\(30deg\)/);

  await expand.click();
  await expect(textTab).toHaveAttribute('aria-selected', 'true');
  await expect(groups.getByRole('button', { name: '大きさと位置', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await textGroup(page, '文字');
  await page.getByRole('button', { name: 'この書式で新しい文字を作る' }).click();
  await expect(input).toBeFocused();
  await expect(page.locator('.text-part-actions')).toHaveText('前面へ移動背面へ移動複製削除');
  await input.fill('テスト');
  const beforeSecond = await preview.getAttribute('src');
  await input.blur();
  await expect(preview).not.toHaveAttribute('src', beforeSecond);
  await page.getByRole('button', { name: '前のパーツ' }).click();
  await expect(input).toHaveValue('ちょっとまって、ほんと！？');
  await page.getByRole('button', { name: '次のパーツ' }).click();
  await expect(input).toHaveValue('テスト');
  await textGroup(page, '大きさと位置');
  await page.getByRole('button', { name: '文字を提出枠の中央へ移動' }).click();
  await expect.poll(getPosition).not.toBe(initialX);
  await textGroup(page, '文字');
  await page.getByRole('button', { name: '前のパーツ' }).click();
  await plane.scrollIntoViewIfNeeded();
  const centeredFrame = await plane.boundingBox();
  await page.mouse.click(centeredFrame.x + centeredFrame.width / 2, centeredFrame.y + centeredFrame.height / 2);
  await expect(input).toHaveValue('テスト');
  await textGroup(page, 'プリセット');
  await presets.selectOption({ label: '書式7' });
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '選んだプリセットを削除する' }).click();
  await expect(presets.locator('option')).toHaveCount(9);
  await imageTab.click();
  const composedSource = await preview.getAttribute('src');
  await page.getByLabel('文字を隠す').check();
  await expect(live).toBeVisible();
  await expect(preview).toHaveAttribute('src', composedSource);
  await textTab.click();
  await expect(live).toBeHidden();
  await imageTab.click();
  await page.getByLabel('文字を隠す').uncheck();
  await expect(live).toBeHidden();
  await openPanel(page, '詳しい数値を見る');
  await expect(page.getByText(/原画換算 X 0px \/ Y 0px/)).toBeVisible();
  await expect(page.getByRole('button', { name: '右に移動', exact: true })).toHaveCSS('touch-action', 'manipulation');
  await saved(page);
  const previewBytes = await preview.evaluate(async image => Array.from(new Uint8Array(await (await fetch(image.src)).arrayBuffer())));
  await page.getByRole('link', { name: 'この画像を保存する', exact: true }).click();
  await page.getByLabel('書き出しサイズ').selectOption('1');
  await page.getByRole('button', { name: 'この画像を保存する', exact: true }).click();
  const exportedBytes = await page.getByRole('link', { name: '01.png を端末に保存する' }).evaluate(async link =>
    Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())));
  expect(exportedBytes).toEqual(previewBytes);
});

base('composes lettering behind transparent artwork at submission and 4x sizes', async ({ page }) => {
  await page.goto('./');
  const result = await page.evaluate(async () => {
    const { processImage } = await import('./js/image-render.mjs');
    const { createTextPart } = await import('./js/text-model.mjs');
    const source = document.createElement('canvas');
    source.width = source.height = 180;
    const ctx = source.getContext('2d');
    ctx.fillStyle = '#0000FF';
    ctx.fillRect(75, 45, 50, 65);
    const blob = await new Promise(resolve => source.toBlob(resolve));
    const part = { ...createTextPart(undefined, 'MMMMM'), color: '#FF0000', outline: { enabled: false, color: '#000000', width: 0 },
      size: 30, x: 12, y: 60 };
    const settings = { scale: 1, x: 0, y: 0, threshold: 242, transparent: false, keepLayout: true };
    async function render(layer, scale) {
      const { png } = await processImage({ blob, type: 'emoji', settings: { ...settings, textParts: [{ ...part, layer }] }, outputScale: scale });
      const decoded = await createImageBitmap(png);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = decoded.width;
      const context = canvas.getContext('2d');
      context.drawImage(decoded, 0, 0);
      const data = context.getImageData(0, 0, decoded.width, decoded.height).data;
      let covered = 0, exposed = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== 255 || data[i+1] || data[i+2] || data[i+3] !== 255) continue;
        const x = (i / 4) % decoded.width / scale;
        const y = Math.floor(i / 4 / decoded.width) / scale;
        if (x >= 75 && x < 125 && y >= 45 && y < 110) covered++;
        else exposed++;
      }
      return { covered, exposed };
    }
    return Promise.all([render('front', 1), render('back', 1), render('back', 4)]);
  });
  expect(result[0].covered).toBeGreaterThan(0);
  for (const entry of result.slice(1)) {
    expect(entry.covered).toBe(0);
    expect(entry.exposed).toBeGreaterThan(0);
  }
});

imageTest('manages saved presets and installs, exports, restores and removes a series font', async ({ profile: { page } }) => {
  imageTest.setTimeout(90000);
  await page.goto('./');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles('test/fixtures/phase-4-sticker-8.zip');
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await expect(page.getByRole('heading', { name: 'Phase 4検証スタンプ', exact: true })).toBeVisible();
  const workURL = page.url();
  async function openEditor() {
    await page.getByRole('link', { name: '画像一覧を開く', exact: true }).click();
    await expect(page.getByText('8件の判定が完了しました。', { exact: true })).toBeVisible();
    await numberCard(page, '001').getByRole('link', { name: 'この画像を調整' }).click();
    await page.getByRole('tab', { name: '文字入れ' }).click();
  }
  await openEditor();
  await page.getByRole('button', { name: '文字パーツを追加する' }).click();
  const text = page.getByLabel('パーツの文字（入力を確定すると保存）');
  await text.fill('フォント追加');
  await text.blur();
  await expect(page.getByRole('button', { name: /^1 フォント追加/ })).toBeVisible();
  await saved(page);
  await openPanel(page, 'フォントファイルを追加・削除する');
  const upload = page.getByLabel('フォントファイル', { exact: true });
  await upload.setInputFiles('site/fonts/dela-400.woff2');
  await page.getByLabel('フォントの表示名').fill('検証用追加書体');
  await page.getByRole('button', { name: 'このフォントを追加する' }).click();
  const font = page.getByRole('combobox', { name: 'フォント', exact: true });
  await expect(font.locator('option').filter({ hasText: '検証用追加書体' })).toHaveCount(1);
  await font.selectOption({ label: '検証用追加書体' });
  const rename = page.getByLabel('検証用追加書体 の新しい表示名');
  await rename.fill('');
  await page.getByRole('button', { name: '表示名を変更する' }).click();
  await expect(page.getByText('フォントの表示名を1〜60文字で入力してください。')).toBeVisible();
  await rename.fill('変更した書体名');
  await page.getByRole('button', { name: '表示名を変更する' }).click();
  await expect(font.locator('option').filter({ hasText: '変更した書体名' })).toHaveCount(1);
  await page.getByLabel('画像の背面に置く').check();
  const preview = page.getByAltText('提出画像のプレビュー');
  await expect(page.locator('.text-part-box')).toBeVisible();
  await textGroup(page, 'プリセット');
  await page.getByLabel('プリセット名', { exact: true }).fill('書式A');
  await page.getByRole('button', { name: 'この書式をプリセットに保存する' }).click();
  await textGroup(page, '色とフチ');
  await page.getByLabel('文字色コード').fill('#68A020');
  await page.getByLabel('文字色コード').blur();
  await textGroup(page, 'プリセット');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '選択中のパーツの書式で上書きする' }).click();
  await expect(page.getByText('プリセットを更新しました。')).toBeVisible();
  await expect(page.getByRole('combobox', { name: '使うプリセット' }).locator('option')).toHaveText('書式A');
  await page.getByLabel('変更後のプリセット名').fill('');
  await page.getByRole('button', { name: '名前を変更する' }).click();
  await expect(page.getByText('プリセット名を入力してください。')).toBeVisible();
  await page.getByLabel('プリセット名', { exact: true }).fill('書式B');
  await page.getByRole('button', { name: 'この書式をプリセットに保存する' }).click();
  await page.getByLabel('変更後のプリセット名').fill('書式B');
  await page.getByRole('button', { name: '名前を変更する' }).click();
  await expect(page.getByText('同じ名前のプリセットがあります。', { exact: false })).toBeVisible();
  await page.getByLabel('変更後のプリセット名').fill('更新した書式');
  await page.getByRole('button', { name: '名前を変更する' }).click();
  await expect(page.getByText('プリセット名を変更しました。')).toBeVisible();
  await textGroup(page, '文字');
  await page.getByRole('button', { name: '選んだ書式を適用する' }).click();
  await expect(font).toHaveValue(/^custom-/);
  await saved(page);
  const editorURL = page.url();
  const bytes = await preview.evaluate(async image => Array.from(new Uint8Array(await (await fetch(image.src)).arrayBuffer())));
  await page.getByRole('link', { name: 'この画像を保存する', exact: true }).click();
  await page.getByLabel('書き出しサイズ').selectOption('1');
  await page.getByRole('button', { name: 'この画像を保存する', exact: true }).click();
  const exported = await page.getByRole('link', { name: '01.png を端末に保存する' }).evaluate(async link =>
    Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())));
  expect(exported).toEqual(bytes);
  await page.goto(workURL);
  await openPanel(page, '控えの保存');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'バックアップZIPを書き出す' }).click();
  const archive = await readFile(await (await downloaded).path());
  const zip = await JSZip.loadAsync(archive);
  const manifest = JSON.parse(await zip.file('design.json').async('string'));
  expect(manifest.series.textPresets[0]).toMatchObject({ name: '更新した書式', color: '#68A020' });
  expect(await zip.file(manifest.series.customFonts[0].file).async('nodebuffer')).toEqual(await readFile('site/fonts/dela-400.woff2'));
  await page.goto(editorURL);
  await page.reload();
  const tab = page.getByRole('tab', { name: '文字入れ' });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: /^1 フォント追加/ }).click();
  await openPanel(page, 'フォントファイルを追加・削除する');
  page.once('dialog', async dialog => {
    expect(dialog.message()).toContain('Noto Sans JP');
    await dialog.accept();
  });
  await page.getByRole('button', { name: '変更した書体名 を削除する' }).click();
  await expect(font.locator('option').filter({ hasText: '削除済みフォント' })).toHaveCount(1);
  await page.goto('./');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles({ name: 'font.zip', buffer: archive, mimeType: 'application/zip' });
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await openEditor();
  await page.getByRole('button', { name: /^1 フォント追加/ }).click();
  await expect(font.locator('option').filter({ hasText: '変更した書体名' })).toHaveCount(1);
});

imageTest('一括縮小は未確認・未調整だけに適用し、文字と絵をまとめて縮小できる', async ({ profile: { page } }) => {
  const zip = await JSZip.loadAsync(await readFile(new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url)));
  const manifest = JSON.parse(await zip.file('design.json').async('string'));
  const [first, ok, adjusted, fixed] = manifest.work.designs;
  for (const row of [first, ok, adjusted]) {
    row.imageProduction.settings.textParts = [
      { ...createTextPart(undefined, 'ABC'), x: 339, y: 33, size: 48, color: '#FF0000' }
    ];
  }
  first.imageReview = adjusted.imageReview = fixed.imageReview = 'pending';
  adjusted.imageProduction.settings.scale = 1.05;
  zip.file('design.json', JSON.stringify(manifest));
  await page.goto('./');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles({
    name: 'shrink.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await page.getByRole('link', { name: '画像確認・完成イメージを見る' }).click();
  await expect(page.getByText('8件の判定が完了しました。')).toBeVisible();
  const edge = '提出画像の端に絵が触れています。';
  await expect(numberCard(page, '001').getByText(edge, { exact: true })).toBeVisible();
  const open = page.getByRole('button', { name: '未確認の画像を一括縮小する' });
  const dialog = page.getByRole('dialog', { name: '一括縮小のプレビュー' });
  const confirm = dialog.getByRole('button', { name: 'プレビューの内容で一括縮小する' });
  const thumb = page.getByAltText('001 の提出画像', { exact: true });
  const initial = await thumb.getAttribute('src');
  await open.click();
  await expect(dialog.getByText('1件に縮小を適用できます。')).toBeVisible();
  await expect(dialog.getByText('確認状態が未確認ではないため対象外').first()).toBeVisible();
  await expect(dialog.getByText('調整済み・対象外')).toBeVisible();
  const layout = await dialog.getByAltText('001 の一括縮小プレビュー').evaluate(async (img, original) => {
    await img.decode();
    const before = new Image();
    before.src = original;
    await before.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext('2d');
    function bounds(source) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const bounds = [[Infinity, -Infinity], [Infinity, -Infinity]];
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 180) continue;
        const x = i / 4 % canvas.width;
        const range = bounds[data[i] > 200 && data[i + 1] < 40 && data[i + 2] < 40 ? 0 : 1];
        range[0] = Math.min(range[0], x);
        range[1] = Math.max(range[1], x);
      }
      return bounds;
    }
    return { before: bounds(before), after: bounds(img), width: canvas.width };
  }, initial);
  const center = layout.width / 2;
  const [firstRatio, secondRatio] = layout.after.map(([, right], i) =>
    (right - center) / (layout.before[i][1] - center));
  expect(firstRatio).toBeGreaterThan(.8);
  expect(firstRatio).toBeLessThan(.99);
  expect(Math.abs(firstRatio - secondRatio)).toBeLessThan(.035);
  await dialog.getByRole('button', { name: 'キャンセル' }).click();
  await expect(thumb).toHaveAttribute('src', initial);
  await open.click();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText('1件を縮小しました。縮小した画像に端の警告はありません。')).toBeVisible();
  await expect(numberCard(page, '001').getByText(edge, { exact: true })).toHaveCount(0);

  await open.click();
  await dialog.getByLabel('縮小の方法').selectOption('fixed');
  await dialog.getByLabel('縮小後の大きさ（%）').fill('95');
  await dialog.getByRole('button', { name: '縮小後をプレビューする' }).click();
  await expect(dialog.getByText('1件に縮小を適用できます。')).toBeVisible();
  await confirm.click();
  await expect(page.getByText('1件を縮小しました。縮小した画像に端の警告はありません。')).toBeVisible();
  await saved(page);
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await openPanel(page, '控えの保存');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'バックアップZIPを書き出す' }).click();
  const archive = await JSZip.loadAsync(await readFile(await (await download).path()));
  const updated = JSON.parse(await archive.file('design.json').async('string'));
  expect(updated.schemaVersion).toBe(1);
  const frames = updated.work.designs.slice(0, 4).map(row => row.imageProduction.settings);
  expect(frames[0].compositionScale).toBeLessThan(1);
  expect(frames[0].textParts).toEqual(first.imageProduction.settings.textParts);
  expect(frames[1].compositionScale).toBeUndefined();
  expect(frames[2].compositionScale).toBeUndefined();
  expect(frames[2].scale).toBe(1.05);
  expect(frames[3].compositionScale).toBe(.95);
});
