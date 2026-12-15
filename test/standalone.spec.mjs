import { persistentTest } from './fixtures/persistent-page.mjs';
import { test, expect } from 'playwright/test';
import { readFile } from 'node:fs/promises';

async function openNew(page) {
  await page.goto('./');
  await page.getByRole('link', { name: '新しく作る', exact: true }).click();
  await page.getByLabel('制作種別').selectOption('sticker');
  await expect(page.getByLabel('シリーズ名', { exact: true })).toHaveCount(0);
}

test('単発の手入力はシリーズを作らず、先頭のボタンで設計相談へ進む', async ({ page }) => {
  await openNew(page);
  await page.getByText('直接入力する（予備）', { exact: true }).click();
  await page.getByLabel('作品セット名', { exact: true }).fill('手入力の試作');
  await page.getByRole('button', { name: '作品セットを作成する' }).click();
  await expect(page.getByRole('heading', { name: '手入力の試作' })).toBeVisible();
  await expect(page.locator('main > :first-child')).toHaveText(/制作中次にやること/);
  await page.getByRole('button', { name: '次にやること · 設計を相談' }).click();
  await expect(page).toHaveURL(/\/consult$/);
  await expect(page.getByLabel('相談文の全文')).toHaveValue(/series.name は省略/);
});

persistentTest('単発JSON・文字区分・シリーズ化・正式タイトルをモバイル幅で確認する', async ({ page }) => {
  persistentTest.setTimeout(60000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async text => { window.copied = text; } }
  }));
  await openNew(page);
  await page.getByText('ChatGPTで相談して決める').click();
  await page.getByRole('button', { name: '相談文をコピーする' }).click();
  await expect.poll(() => page.evaluate(() => window.copied)).toContain('series.name を省略');
  const answer = JSON.parse(await readFile(new URL('./fixtures/sticker-8.json', import.meta.url), 'utf8'));
  delete answer.series.name;
  answer.set.name = '鳥の返事・試作';
  answer.set.referenceMode = 'work';
  answer.series.style = '色鉛筆';
  ['manual', 'ai', 'none'].forEach((mode, i) => { answer.emojis[i].textMode = mode; });
  await page.getByLabel('相談の答えを貼り付ける').fill(JSON.stringify(answer));
  await page.getByRole('button', { name: 'ChatGPTの答えを取り込む' }).click();
  await expect(page.getByRole('heading', { name: answer.set.name })).toBeVisible();
  const workUrl = page.url();
  const id = workUrl.split('/').at(-1);
  await expect(page.locator('#breadcrumbs a')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.getByText('各番号の設計を開く', { exact: true }).click();
  await expect(page.locator('.design-list strong').filter({ hasText: '★' })).toHaveText(['001 ★　' + answer.emojis[0].phrase]);
  await page.locator('.design-list a[href$="/design/001"]').click();
  await expect(page.getByRole('heading', { name: /001.*★/ })).toBeVisible();
  await expect(page.getByLabel('文言', { exact: true })).toHaveValue(answer.emojis[0].phrase);
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await page.getByRole('button', { name: '次にやること · 画像制作' }).click();
  await expect(page.getByLabel('指示文の全文').first()).toHaveValue(/001 ★[\s\S]*十分な余白/);
  await page.goto(workUrl);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGN47mPzHwAF/AJviMASPQAAAABJRU5ErkJggg==', 'base64');
  await page.getByLabel('登録する画像を選ぶ', { exact: true }).first()
    .setInputFiles({ name: 'reference.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByAltText('登録された参照画像')).toBeVisible({ timeout: 20000 });
  const snapshot = () => page.evaluate(async () => {
    const { openDatabase, repository } = await import('./js/db.mjs');
    const db = await openDatabase();
    try {
      const { series: [series], works: [work], images: [ref] } = await repository(db).load();
      const { name, ...settings } = series.settings;
      return { name, settings, work, refId: ref.id, refData: Array.from(new Uint8Array(await ref.original.arrayBuffer())) };
    } finally {
      db.close();
    }
  });
  const before = await snapshot();
  await page.getByText('この作品をシリーズ化する', { exact: true }).click();
  await page.getByLabel('シリーズ名', { exact: true }).fill('鳥のシリーズ');
  await page.getByRole('button', { name: 'シリーズ化する', exact: true }).click();
  await expect(page.getByRole('heading', { name: '鳥のシリーズ', exact: true })).toBeVisible();
  expect(await snapshot()).toEqual({ ...before, name: '鳥のシリーズ' });
  await page.getByRole('link', { name: answer.set.name }).click();
  await expect(page).toHaveURL(workUrl);
  await expect(page.getByAltText('登録された参照画像')).toBeVisible();

  await page.getByRole('link', { name: '提出準備・最終チェックとZIP' }).click();
  const warning = page.getByRole('button', { name: 'タイトルは作業名のままです' });
  const copy = page.getByRole('button', { name: '公開情報の相談文をコピーする' });
  await warning.click();
  await expect(copy).toBeFocused();
  await copy.click();
  await expect.poll(() => page.evaluate(() => window.copied)).toContain('正式タイトルを決める');
  await page.getByRole('link', { name: '公開情報を編集する' }).click();
  await page.getByLabel('登録用JSON').fill(JSON.stringify({
    version: 1, workSetId: id, productType: 'sticker', titleJa: '色鉛筆の鳥', titleEn: 'Colored Pencil Bird'
  }));
  await page.getByRole('button', { name: 'ChatGPTの答えを取り込む' }).click();
  await page.getByRole('link', { name: '提出準備に戻る' }).click();
  await expect(warning).toHaveCount(0);
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await expect(page.getByRole('heading', { name: '色鉛筆の鳥' })).toBeVisible();
  expect((await snapshot()).work.name).toBe(answer.set.name);
});
