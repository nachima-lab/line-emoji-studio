import { test, expect, chromium, webkit } from 'playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';

const saved = page => expect(page.locator('#save-status')).toHaveAttribute('data-state', 'saved');
const main = page => page.locator('main');
async function addSeries(page, kind = '絵文字', name = '検証シリーズ') {
  await page.goto('./');
  await main(page).getByRole('link', { name: kind + 'を作る' }).click();
  await page.getByLabel('シリーズ名', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'シリーズを作成する' }).click();
  await expect(main(page).getByRole('heading', { name, exact: true })).toBeVisible();
  await saved(page);
}
async function addWork(page, name = '検証作品') {
  await page.getByLabel('作品セット名', { exact: true }).fill(name);
  await page.getByRole('button', { name: '作品セットを作成する' }).click();
  await expect(main(page).getByRole('heading', { name, exact: true })).toBeVisible();
  await saved(page);
}
async function databaseMarker(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('line-emoji-studio', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const get = open.result.transaction('meta').objectStore('meta').get('lastWrite');
      get.onsuccess = () => { resolve(get.result?.time); open.result.close(); };
      get.onerror = () => reject(get.error);
    };
  }));
}

test('作成・項目編集・検索・制作工程・戻る進む・削除', async ({ page }) => {
  await page.goto('./');
  await main(page).getByRole('link', { name: 'スタンプを作る' }).click();
  await page.getByRole('button', { name: 'シリーズを作成する' }).click();
  await expect(main(page).getByRole('alert')).toHaveText('シリーズ名を入力してください。');
  await addSeries(page, 'スタンプ', '長い名前'.repeat(30));
  const seriesUrl = page.url();
  await page.getByRole('navigation').getByRole('link', { name: 'スタンプ' }).click();
  await page.getByLabel('シリーズ名で検索').fill('名前');
  await expect(main(page).getByRole('link', { name: '長い名前'.repeat(30) })).toBeVisible();
  await main(page).getByRole('link', { name: '長い名前'.repeat(30) }).click();
  await page.getByRole('link', { name: '共通設定を編集する' }).click();
  await page.getByLabel('想定購入者').fill('一行目\n二行目');
  await page.getByLabel('背景').fill('透明\n追加メモ');
  await saved(page);
  await page.reload();
  await expect(page.getByLabel('想定購入者')).toHaveValue('一行目\n二行目');
  await expect(page.getByLabel('背景')).toHaveValue('透明\n追加メモ');
  await expect(page.getByLabel('設定個数').locator('option')).toHaveText(['8個', '16個', '24個', '32個', '40個']);
  await addWork(page);
  await expect(main(page).locator('ol li')).toHaveCount(6);
  await expect(main(page).getByText('0 / 8 件完成')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goBack();
  expect(page.url()).toBe(seriesUrl);
  await page.goForward();
  await expect(main(page).getByRole('heading', { name: '検証作品' })).toBeVisible();
  await page.goBack();
  await page.getByLabel('作品セット名で検索').fill('該当なし');
  await expect(main(page).getByText('該当する作品セットがありません。', { exact: false })).toBeVisible();
  await page.getByLabel('作品セット名で検索').fill('検証');
  await page.getByLabel('制作ステータスで絞り込む').selectOption('selling');
  await expect(main(page).getByRole('link', { name: '検証作品' })).toHaveCount(0);
  await page.getByLabel('制作ステータスで絞り込む').selectOption('production');
  await expect(main(page).getByRole('link', { name: '検証作品' })).toBeVisible();
  const marker = await databaseMarker(page);
  await page.getByRole('link', { name: 'シリーズの削除を確認する' }).click();
  await expect(main(page).getByText('作品セット 1 件', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: '削除を取り消す' }).click();
  expect(await databaseMarker(page)).toBe(marker);
  await page.getByRole('link', { name: 'シリーズの削除を確認する' }).click();
  await page.getByRole('button', { name: 'シリーズと関連作品を削除する' }).click();
  await expect(page.locator('#notice')).toContainText('削除しました');
  await page.getByLabel('シリーズ名で検索').fill('長い名前');
  await expect(main(page).getByText('該当するシリーズがありません。', { exact: false })).toBeVisible();
});

test('書き出し・ZIPプレビュー・複製復元・不正ZIPの理由表示', async ({ page }) => {
  await addSeries(page);
  await expect(page.getByLabel('設定個数').locator('option')).toHaveText(['24個', '32個', '40個']);
  await addWork(page);
  const originalPath = page.url();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'バックアップZIPを書き出す' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain('バックアップ_提出不可');
  const buffer = await new Promise((resolve, reject) => {
    download.createReadStream().then(stream => {
      const chunks = [];
      stream.on('data', chunk => chunks.push(chunk));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    }, reject);
  });
  const zip = await JSZip.loadAsync(buffer);
  const manifest = JSON.parse(await zip.file('design.json').async('string'));
  expect(manifest.schemaVersion).toBe(1);
  expect(manifest.work.designs).toHaveLength(24);
  await main(page).getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  const file = page.getByLabel('制作室のバックアップZIPを選ぶ');
  await file.setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('bad zip') });
  await expect(main(page).getByRole('alert')).toContainText('ZIPを読み込めません');
  await file.setInputFiles({ name: '作品.zip', mimeType: 'application/zip', buffer });
  await expect(main(page).getByText('検証作品・24個・画像 0 件')).toBeVisible();
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await expect(page.locator('#notice')).toContainText('複製復元しました');
  expect(page.url()).not.toBe(originalPath);
  await page.goto(originalPath);
  await expect(main(page).getByRole('heading', { name: '検証作品', exact: true })).toBeVisible();
});

test('診断失敗が再読み込み後に残り再試行で保存完了', async ({ page }) => {
  await addSeries(page);
  await page.getByRole('link', { name: '保存診断' }).click();
  await page.getByRole('button', { name: '保存失敗を再現する' }).click();
  await expect(page.locator('#save-status')).toHaveAttribute('data-state', 'failed');
  await expect(page.locator('#save-text')).toContainText('診断用に書き込みを中断');
  await expect(page.getByRole('link', { name: '作品のバックアップへ' })).toBeVisible();
  await page.reload();
  await expect(page.locator('#save-status')).toHaveAttribute('data-state', 'failed');
  await page.getByRole('button', { name: '保存を再試行する' }).click();
  await saved(page);
  await expect(page.locator('#save-text')).toContainText('保存済み（');
});

test('タブの閉じ直しとブラウザ再起動で保存済みデータを復元', async ({}, info) => {
  const profile = await mkdtemp(join(tmpdir(), 'line-studio-browser-'));
  const isWebKit = info.project.name.startsWith('webkit');
  const browser = isWebKit ? webkit : chromium;
  const options = { baseURL: info.project.use.baseURL, executablePath: isWebKit ? undefined : process.env.CHROMIUM_PATH };
  let context;
  try {
    context = await browser.launchPersistentContext(profile, options);
    let page = context.pages()[0] ?? await context.newPage();
    await addSeries(page);
    const url = page.url();
    await page.getByLabel('その他の共通ルール').fill('ブラウザ再起動の検証');
    await saved(page);
    const reopenedTab = await context.newPage();
    await page.close();
    page = reopenedTab;
    await page.goto(url);
    await expect(page.getByLabel('その他の共通ルール')).toHaveValue('ブラウザ再起動の検証');
    await context.close();
    context = await browser.launchPersistentContext(profile, options);
    page = context.pages()[0] ?? await context.newPage();
    await page.goto(url);
    await expect(page.getByLabel('その他の共通ルール')).toHaveValue('ブラウザ再起動の検証');
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('入力直後の再読み込みで最新の変更を回復する', async ({ page }) => {
  await addSeries(page);
  await page.evaluate(() => {
    const input = document.querySelector('textarea[name="rules"]');
    input.value = '貼り付け直後の長文\n'.repeat(80);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
    if (document.querySelector('#save-status').dataset.state !== 'dirty') {
      throw new Error('入力直後に未保存と表示されていません。');
    }
    location.reload();
  }).catch(error => {
    if (!String(error).includes('Execution context was destroyed')) throw error;
  });
  await expect(page.getByLabel('その他の共通ルール')).toHaveValue('貼り付け直後の長文\n'.repeat(80));
  await saved(page);
});
