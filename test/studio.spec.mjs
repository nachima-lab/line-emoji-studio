import { persistentTest as referenceTest } from './fixtures/persistent-page.mjs';
import { seedSeries } from './fixtures/seed-series.mjs';
import { test, expect, chromium, webkit } from 'playwright/test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';

async function openPanel(page, name) {
  const panel = page.locator('summary').and(page.getByText(name, { exact: true }));
  if (name === '決めごとを開く' && await page.getByText('決めごとを閉じる', { exact: true }).isVisible()) return;
  await panel.waitFor();
  if (!await panel.evaluate(node => node.parentElement.open)) await panel.click();
}


const saved = page => expect(page.locator('#save-status')).toHaveAttribute('data-state', 'saved');
const main = page => page.locator('main');
async function addSeries(page, kind = '絵文字', name = '検証シリーズ') {
  await seedSeries(page, kind === 'スタンプ' ? 'sticker' : 'emoji', { name });
  await saved(page);
}
async function addWork(page, name = '検証作品') {
  await openPanel(page, '作品セットを作る');
  await page.getByLabel('作品セット名', { exact: true }).fill(name);
  await page.getByRole('button', { name: '作品セットを作成する' }).click();
  await expect(main(page).getByRole('heading', { name, exact: true })).toBeVisible();
  await saved(page);
}
async function databaseMarker(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('line-emoji-studio');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const get = open.result.transaction('meta').objectStore('meta').get('lastWrite');
      get.onsuccess = () => { resolve(get.result?.time); open.result.close(); };
      get.onerror = () => reject(get.error);
    };
  }));
}

test('作成・項目編集・検索・制作工程・戻る進む・削除', async ({ page }) => {
  await addSeries(page, 'スタンプ', '長い名前'.repeat(30));
  const seriesUrl = page.url();
  await page.getByRole('navigation').getByRole('link', { name: 'スタンプ' }).click();
  await page.getByLabel('シリーズ名で検索').fill('名前');
  await expect(main(page).getByRole('link', { name: '長い名前'.repeat(30) })).toBeVisible();
  await main(page).getByRole('link', { name: '長い名前'.repeat(30) }).click();
  await openPanel(page, '決めごとを開く');
  await page.getByLabel('想定購入者').fill('一行目\n二行目');
  await page.getByLabel('背景').fill('透明\n追加メモ');
  await saved(page);
  await page.reload();
  await openPanel(page, '決めごとを開く');
  await expect(page.getByLabel('想定購入者')).toHaveValue('一行目\n二行目');
  await expect(page.getByLabel('背景')).toHaveValue('透明\n追加メモ');
  await openPanel(page, '作品セットを作る');
  await expect(page.getByLabel('設定個数').locator('option')).toHaveText(['8個', '16個', '24個', '32個', '40個']);
  await addWork(page);
  await expect(main(page).locator('ol li')).toHaveCount(5);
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
  await openPanel(page, '作品セットを作る');
  await expect(page.getByLabel('設定個数').locator('option')).toHaveText(['24個', '32個', '40個']);
  await addWork(page);
  const originalPath = page.url();
  const downloadPromise = page.waitForEvent('download');
  await openPanel(page, '控えの保存');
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
  await page.getByRole('link', { name: '設定', exact: true }).click();
  await page.getByRole('link', { name: '保存診断を開く' }).click();
  await page.getByRole('button', { name: '保存失敗を再現する' }).click();
  await expect(page.locator('#save-status')).toHaveAttribute('data-state', 'failed');
  await expect(page.locator('#save-text')).toContainText('端末への保存に失敗しました。');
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
    await openPanel(page, '決めごとを開く');
    await page.getByLabel('その他の共通ルール').fill('ブラウザ再起動の検証');
    await saved(page);
    const reopenedTab = await context.newPage();
    await page.close();
    page = reopenedTab;
    await page.goto(url);
    await openPanel(page, '決めごとを開く');
    await expect(page.getByLabel('その他の共通ルール')).toHaveValue('ブラウザ再起動の検証');
    await context.close();
    context = await browser.launchPersistentContext(profile, options);
    page = context.pages()[0] ?? await context.newPage();
    await page.goto(url);
    await openPanel(page, '決めごとを開く');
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
  await openPanel(page, '決めごとを開く');
  await expect(page.getByLabel('その他の共通ルール')).toHaveValue('貼り付け直後の長文\n'.repeat(80));
  await saved(page);
});

const readFixture = name => readFile(new URL('./fixtures/' + name, import.meta.url));
async function downloadBytes(page, name) {
  if (name === 'バックアップZIPを書き出す') await openPanel(page, '控えの保存');
  const next = page.waitForEvent('download');
  await page.getByRole('button', { name, exact: true }).click();
  const download = await next;
  return { filename: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}
async function importJSON(page, json) {
  await page.getByRole('link', { name: /^(ChatGPTの答えを取り込む|個別設計を再取り込み)$/ }).click();
  await page.getByLabel('設計JSONの貼り付け').fill(json);
  await page.getByRole('button', { name: '内容を確認', exact: true }).click();
}

for (const [kind, fixture, count] of [['絵文字', 'emoji-24.json', 24], ['スタンプ', 'sticker-8.json', 8]]) {
  test(kind + ' 全件取込、差分の履歴、JSON書き出し往復', async ({ page }) => {
    await addSeries(page, kind);
    await addWork(page);
    const data = await readFixture(fixture);
    const initial = JSON.parse(data);
    const partial = { ...initial, emojis: initial.emojis.slice(0, 1) };
    await importJSON(page, JSON.stringify(partial));
    await expect(main(page).getByRole('alert')).toContainText('不足番号 — 002');
    if (kind === 'スタンプ') {
      for (const [bad, reason] of [
        ['```json\n{}\n```', 'コードブロック'],
        [JSON.stringify({ series: initial.series, set: initial.set, stickers: [] }), '配列キーは emojis'],
        [JSON.stringify({ ...initial, emojis: [{ ...initial.emojis[0], number: '009' }] }), '009：番号がこのセットの範囲外'],
        [JSON.stringify({ ...initial, emojis: [{ ...initial.emojis[0], mainColor: '' }] }), '001：mainColor が空文字']
      ]) {
        await page.getByLabel('設計JSONの貼り付け').fill(bad);
        await page.getByRole('button', { name: '内容を確認', exact: true }).click();
        await expect(main(page).getByRole('alert')).toContainText(reason);
      }
    }
    await page.getByLabel('設計JSONの貼り付け').fill(data.toString());
    await page.getByRole('button', { name: '内容を確認', exact: true }).click();
    await expect(main(page).getByText(count + '件が更新対象です。')).toBeVisible();
    await page.getByRole('button', { name: 'この内容で一括更新' }).click();
    await expect(main(page).getByText(count + '件を完成扱いに更新しました。')).toBeVisible();
    await page.getByRole('link', { name: '作品セットに戻る' }).click();
    await expect(main(page).getByText('個別設計 ' + count + '/' + count, { exact: true })).toBeVisible();
    await expect(main(page).locator('.design-list .complete')).toHaveCount(count);
    await openPanel(page, '各番号の設計を開く');
    await main(page).locator('.design-list a').first().click();
    await page.getByText('この番号の変更履歴（日時・変更前後）').click();
    await expect(main(page).getByRole('heading', { name: /JSON取込/ })).toBeVisible();
    await expect(main(page).getByText('変更後 — 検証001', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: '作品セットに戻る' }).click();
    await page.getByRole('link', { name: '設計JSONを書き出す' }).click();
    const { filename, bytes } = await downloadBytes(page, '全番号の設計JSONをファイル保存');
    expect(filename).toContain('検証作品');
    expect(JSON.parse(bytes)).toEqual({
      ...initial, set: { ...initial.set, protagonist: 'inherit', referenceMode: 'none', referenceRole: 'inherit' }
    });
    await page.getByRole('link', { name: '作品セットに戻る' }).click();
    await importJSON(page, bytes.toString());
    await expect(main(page).getByText('001 の差分（0項目）')).toBeVisible();
  });
}

test('手動編集と下書きを保持し、再取込で項目ごとに反映を選べる', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async value => { window.clipboardValue = value; }
    } });
  });
  await addSeries(page, 'スタンプ');
  const seriesUrl = page.url();
  await openPanel(page, '決めごとを開く');
  await expect(page.getByRole('button', { name: /をコピー$/ })).toHaveCount(13);
  await page.getByLabel('絵柄', { exact: true }).fill('手描き');
  await page.getByRole('button', { name: '絵柄をコピー' }).click();
  expect(await page.evaluate(() => window.clipboardValue)).toBe('手描き');
  await addWork(page);
  const workUrl = page.url();
  await openPanel(page, '各番号の設計を開く');
  await page.locator('.design-list a[href$="/design/001"]').click();
  await expect(main(page).locator('textarea')).toHaveCount(16);
  await page.getByLabel('文言', { exact: true }).fill('手動入力');
  await page.getByLabel('この画像の設計を完成にする').check();
  await page.getByLabel('文字なし', { exact: true }).check();
  await expect(page.getByRole('button', { name: '保存を再試行する' })).toBeHidden();
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await openPanel(page, '各番号の設計を開く');
  await expect(main(page).getByText('手動入力', { exact: false })).toBeVisible();
  const incoming = JSON.parse(await readFixture('sticker-8.json'));
  incoming.emojis = incoming.emojis.slice(0, 1);
  incoming.series.name = '入力側のシリーズ';
  incoming.set.name = '入力側の作品';
  await importJSON(page, JSON.stringify(incoming));
  await expect(main(page).getByText('差分は初期状態ですべて反映します。', { exact: false })).toBeVisible();
  const pasteUrl = page.url();
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await expect(page.locator('#notice')).toBeHidden();
  await page.goto(pasteUrl);
  await expect(page.getByLabel('設計JSONの貼り付け')).toHaveValue(JSON.stringify(incoming));
  await page.getByRole('button', { name: '内容を確認', exact: true }).click();
  await expect(main(page).getByLabel('シリーズ名の反映方法')).toBeHidden();
  await expect(page.getByRole('button', { name: 'この内容で一括更新' })).toBeVisible();
  await openPanel(page, '差分一覧を開く');
  await expect(main(page).getByLabel('シリーズ名の反映方法')).toHaveValue('keep');
  await expect(main(page).getByLabel('作品セット名の反映方法')).toHaveValue('keep');
  for (const setting of await page.locator('[aria-label="取込確認"] select').all()) await setting.selectOption('keep');
  await main(page).getByText('001 の差分', { exact: false }).click();
  await expect(page.getByLabel('001 の設計を反映する')).toBeChecked();
  await page.getByLabel('001 の設計を反映する').uncheck();
  await page.getByRole('button', { name: 'この内容で一括更新' }).click();
  await expect(main(page).getByText('反映する変更が選ばれていません。', { exact: false })).toBeVisible();
  await page.goto(seriesUrl);
  await openPanel(page, '決めごとを開く');
  await page.getByLabel('色', { exact: true }).fill('別のシリーズ共通色');
  await saved(page);
  await page.goto(workUrl);
  await openPanel(page, '各番号の設計を開く');
  await main(page).locator('.design-list a').first().click();
  await expect(page.getByLabel('文言', { exact: true })).toHaveValue('手動入力');
  await expect(page.getByLabel('メインカラー')).toHaveValue('');
  await expect(page.getByLabel('この画像の設計を完成にする')).toBeChecked();
  await expect(page.getByLabel('文字なし', { exact: true })).toBeChecked();
  await page.getByText('この番号の変更履歴（日時・変更前後）').click();
  await expect(main(page).getByRole('heading', { name: /手動編集/ })).toHaveCount(3);
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await openPanel(page, '各番号の設計を開く');
  await main(page).locator('.design-list a').nth(1).click();
  await expect(page.getByLabel('文言', { exact: true })).toHaveValue('');
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  await page.getByRole('link', { name: '設計JSONを書き出す' }).click();
  await page.getByRole('button', { name: '全番号の設計JSONをコピー' }).click();
  expect(JSON.parse(await page.evaluate(() => window.clipboardValue)).emojis).toHaveLength(8);
  await page.getByText('番号を選んで部分コピー').click();
  await page.getByLabel('001', { exact: true }).check();
  await page.getByRole('button', { name: '選んだ番号のJSONをコピー' }).click();
  const payload = JSON.parse(await page.evaluate(() => window.clipboardValue));
  expect(payload.emojis.map(item => item.number)).toEqual(['001']);
  expect(payload.emojis[0].phrase).toBe('手動入力');
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  const { bytes } = await downloadBytes(page, 'バックアップZIPを書き出す');
  const zip = await JSZip.loadAsync(bytes);
  const manifest = JSON.parse(await zip.file('design.json').async('string'));
  expect(manifest.work.designs[0].history.map(entry => entry.source)).toEqual(['manual', 'manual', 'manual']);
});

referenceTest('シリーズ貼り付け・参照画像CRUD・設定と画像のZIP互換', async ({ page }) => {
  await seedSeries(page, 'sticker', { name: '検証シリーズ', style: '初期設定' });
  await openPanel(page, '決めごとを開く');
  await expect(page.getByLabel('絵柄', { exact: true })).toHaveValue('初期設定');
  await openPanel(page, 'ChatGPTで相談する');
  await openPanel(page, 'ChatGPTの答えを取り込む');
  await page.getByLabel('相談の答えを貼り付ける').fill('{"style":"更新した絵柄"}');
  await page.getByRole('button', { name: '決めごとの変更を確認する' }).click();
  await page.getByRole('button', { name: '相談で決めた内容を反映する' }).click();
  await openPanel(page, '決めごとを開く');
  await expect(page.getByLabel('絵柄', { exact: true })).toHaveValue('更新した絵柄');
  const seriesUrl = page.url();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGN47mPzHwAF/AJviMASPQAAAABJRU5ErkJggg==', 'base64');
  const file = name => ({ name, mimeType: 'image/png', buffer: png });
  await openPanel(page, '参照画像を用意する');
  await openPanel(page, '参照画像の詳細設定');
  await page.getByLabel('キャラクター基本設計').fill('小さな鳥\n赤い羽');
  await page.getByLabel('シリーズで中心に描くもの').selectOption('character');
  await page.getByRole('combobox', { name: '参照画像でそろえるもの', exact: true }).first().selectOption('character');
  await page.locator('.reference-main-image').getByLabel('登録する画像を選ぶ').setInputFiles(file('series.png'));
  await expect(main(page).getByText('参照画像を保存しました。')).toBeVisible();
  await page.getByRole('button', { name: '参照画像を拡大する' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: '拡大表示を閉じる' }).click();
  await page.locator('.reference-main-image').getByLabel('差し替える画像を選ぶ').setInputFiles(file('series-replacement.png'));
  await expect(main(page).getByText('参照画像を保存しました。')).toBeVisible();
  await addWork(page);
  const workUrl = page.url();
  await openPanel(page, '参照画像の詳細設定');
  await page.getByLabel('作品セットで中心に描くもの').selectOption('text');
  await page.getByLabel('使用する参照画像').selectOption('work');
  await page.getByLabel('参照画像でそろえるもの').selectOption('character');
  await page.locator('.reference-main-image').getByLabel('登録する画像を選ぶ').setInputFiles(file('work.png'));
  await expect(main(page).getByText('参照画像を保存しました。')).toBeVisible();
  const { bytes } = await downloadBytes(page, 'バックアップZIPを書き出す');
  const zip = await JSZip.loadAsync(bytes);
  const manifest = JSON.parse(await zip.file('design.json').async('string'));
  expect(manifest.schemaVersion).toBe(1);
  expect(manifest.series.characterDesign.text).toBe('小さな鳥\n赤い羽');
  expect(manifest.series.protagonist).toBe('character');
  expect(manifest.series.referenceRole).toBe('character');
  expect(manifest.work.protagonist).toBe('text');
  expect(manifest.work.referenceMode).toBe('work');
  expect(manifest.work.referenceRole).toBe('character');
  expect(manifest.images.map(image => image.metadata.name)).toEqual(['series-replacement.png', 'work.png']);
  for (const image of manifest.images) expect(await zip.file(image.originalFile).async('nodebuffer')).toEqual(png);
  for (const url of [workUrl, seriesUrl]) {
    await page.goto(url);
    if (url === seriesUrl) await openPanel(page, '参照画像を用意する');
    await openPanel(page, '参照画像の詳細設定');
    await page.getByRole('button', { name: '参照画像の削除を確認する' }).first().click();
    await page.getByRole('button', { name: '参照画像を削除する', exact: true }).click();
    await expect(main(page).getByText('参照画像を削除しました。')).toBeVisible();
    await expect(page.locator('.reference-main-image').getByLabel('登録する画像を選ぶ')).toBeVisible();
  }
});

test('Phase 0 ZIPと旧IndexedDBデータをPhase 1でそのまま開く', async ({ page }) => {
  const bytes = await readFixture('phase-0-v1.zip');
  const zip = await JSZip.loadAsync(bytes);
  const { series, work } = JSON.parse(await zip.file('design.json').async('string'));
  await page.route('**/migration-seed.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>旧IndexedDBの準備</title>' }));
  await page.goto('./migration-seed.html');
  await page.evaluate(({ series, work }) => new Promise((resolve, reject) => {
    const request = indexedDB.open('line-emoji-studio', 1);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      for (const store of ['series', 'works', 'images', 'meta']) request.result.createObjectStore(store, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const tx = request.result.transaction(['series', 'works'], 'readwrite');
      tx.objectStore('series').add(series);
      tx.objectStore('works').add(work);
      tx.oncomplete = () => { request.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }), { series, work });
  await page.goto('./#/sticker/' + series.id + '/' + work.id);
  await expect(main(page).getByText('個別設計 0/8', { exact: true })).toBeVisible();
  await openPanel(page, '控えの保存');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await expect(main(page).getByText('既存データは上書きされません。', { exact: false })).toBeVisible();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles({ name: 'phase-0-v1.zip', mimeType: 'application/zip', buffer: bytes });
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  await expect(main(page).getByText('個別設計 0/8', { exact: true })).toBeVisible();
});

referenceTest('作品とシリーズを最近の順に絞って表示し、作品セットだけを削除する', async ({ page }) => {
  await page.goto('./');
  await expect(main(page).getByRole('link', { name: 'スタンプシリーズ', exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const { createSeries, createWork, createImage } = await import('./js/model.mjs');
    const { openDatabase, repository } = await import('./js/db.mjs');
    const repo = repository(await openDatabase());
    const time = index => new Date(2024, 0, 1, 12, index).toISOString();
    const series = Array.from({ length: 6 }, (_, i) => ({ ...createSeries('sticker', { name: '連作' + i }), updatedAt: time(i + 12) }));
    const works = Array.from({ length: 6 }, (_, i) => ({ ...createWork(series[0], { name: '作品' + i, count: 8 }), updatedAt: time(i + 20) }));
    const image = createImage(series[0].id, { workId: works[5].id, original: new Blob(['image']) });
    works[5].imageIds.push(image.id);
    await repo.commit({ series, works, images: [image] });
  });
  await page.reload();
  let links = main(page).getByRole('link', { name: /^作品[0-5]$/ });
  await expect(links).toHaveText(['作品5','作品4','作品3','作品2','作品1']);
  await page.getByLabel('制作ステータスで絞り込む').selectOption('production');
  await expect(links).toHaveCount(6);
  await page.getByLabel('制作ステータスで絞り込む').selectOption('');
  await page.getByRole('button', { name: 'すべて表示する' }).click();
  await expect(links).toHaveCount(6);
  await expect(main(page).locator('.kind-badge.sticker')).toHaveCount(6);
  await main(page).getByRole('link', { name: 'スタンプシリーズ', exact: true }).click();
  links = main(page).getByRole('link', { name: /^連作[0-5]$/ });
  await expect(links).toHaveText(['連作0','連作5','連作4','連作3','連作2']);
  await page.getByLabel('シリーズ名で検索').fill('連作');
  await expect(links).toHaveCount(6);
  await page.getByLabel('シリーズ名で検索').clear();
  await page.getByRole('button', { name: 'すべて表示する' }).click();
  await expect(links).toHaveCount(6);
  await main(page).getByRole('link', { name: '連作0', exact: true }).click();
  await page.getByLabel('作品セット名で検索').fill('作品');
  await expect(main(page).getByRole('link', { name: /^作品[0-5]$/ })).toHaveCount(6);
  const target = main(page).locator('li').filter({ has: page.getByRole('link', { name: '作品5', exact: true }) });
  await target.getByRole('link', { name: '削除', exact: true }).click();
  await expect(main(page).getByText(/作品5.*個別設計、登録画像、提出準備/)).toBeVisible();
  await page.getByRole('link', { name: '削除を取り消す' }).click();
  await page.getByRole('link', { name: '作品セットを削除する' }).click();
  await page.getByRole('button', { name: 'この作品セットを削除する' }).click();
  await expect(page.locator('#notice')).toContainText('作品セットを削除しました。');
  await expect(main(page).getByRole('heading', { name: '連作0', exact: true })).toBeVisible();
  await expect(main(page).getByRole('link', { name: /^作品[0-4]$/ })).toHaveCount(5);
  await expect(main(page).getByRole('link', { name: '作品5', exact: true })).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const { openDatabase, repository } = await import('./js/db.mjs');
    const data = await repository(await openDatabase()).load();
    return data.images.length;
  })).toBe(0);
});

test('企画相談からお手本設定を取り込み、再取込では手動設定を保持できる', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async value => { window.clipboardValue = value; } }
  }));
  const data = JSON.parse(await readFile(new URL('./fixtures/sticker-8.json', import.meta.url), 'utf8'));
  Object.assign(data.series, { protagonist: 'motif', referenceRole: 'style', style: '鉛筆線' });
  Object.assign(data.set, { protagonist: 'character', referenceMode: 'work', referenceRole: 'character' });
  await page.goto('./');
  await page.getByRole('link', { name: '新しく作る' }).click();
  await page.getByLabel('制作種別').selectOption('sticker');
  await openPanel(page, 'ChatGPTで相談して決める');
  await expect(page.getByLabel('相談文の全文')).toHaveValue(/登場人物の構成[\s\S]*一度だけ軽く確認/);
  await page.getByRole('button', { name: '相談文をコピーする', exact: true }).click();
  expect(await page.evaluate(() => window.clipboardValue)).toContain('protagonist');
  await page.getByLabel('相談の答えを貼り付ける').fill(JSON.stringify(data));
  await page.getByRole('button', { name: 'ChatGPTの答えを取り込む' }).click();
  await expect(main(page).getByRole('heading', { name: data.set.name, exact: true })).toBeVisible();
  const workUrl = page.url();
  const settings = '参照画像の詳細設定';
  await openPanel(page, settings);
  await expect(page.getByLabel('作品セットで中心に描くもの')).toHaveValue('character');
  await expect(page.getByLabel('使用する参照画像')).toHaveValue('work');
  await expect(page.getByLabel('参照画像でそろえるもの')).toHaveValue('character');
  await page.getByRole('button', { name: '参照画像の相談文をコピーする' }).click();
  expect(await page.evaluate(() => window.clipboardValue)).toContain('質感：鉛筆線');

  await page.getByLabel('作品セットで中心に描くもの').selectOption('text');
  await saved(page);
  data.set.referenceMode = 'series';
  await importJSON(page, JSON.stringify(data));
  await openPanel(page, '差分一覧を開く');
  await expect(page.getByLabel('中心に描くものの反映方法')).toHaveValue('apply');
  await page.getByLabel('中心に描くものの反映方法').selectOption('keep');
  await expect(page.getByLabel('使用する参照画像の反映方法')).toHaveValue('apply');
  await page.getByRole('button', { name: 'この内容で一括更新' }).click();
  await expect(page.getByText(/端末に保存しました。/)).toBeVisible();
  await page.goto(workUrl);
  await openPanel(page, settings);
  await expect(page.getByLabel('作品セットで中心に描くもの')).toHaveValue('text');
  await expect(page.getByLabel('使用する参照画像')).toHaveValue('series');
});

test('表示テーマは端末に追従し、上書きと再読み込みでも下書きと位置が保たれる', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await addSeries(page);
  const html = page.locator('html');
  const theme = page.getByLabel('表示テーマ');
  await expect(theme).toHaveValue('system');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await openPanel(page, '決めごとを開く');
  const field = main(page).getByLabel('絵柄', { exact: true });
  await field.fill('作業中の絵柄');
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(0);
  await theme.selectOption('light');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(field).toHaveValue('作業中の絵柄');
  expect(await page.evaluate(() => scrollY)).toBe(before);
  await saved(page);
  await page.reload();
  await expect(theme).toHaveValue('light');
  await theme.selectOption('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(theme).toHaveValue('dark');
  await theme.selectOption('system');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
});

test('シリーズの参照相談は設定を取り込み、プレビューとコピーの全文が一致する', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async value => { window.clipboardValue = value; } }
  }));
  await addSeries(page);
  await openPanel(page, '決めごとを開く');
  await page.getByLabel('その他の共通ルール', { exact: true })
    .fill('登場キャラ数：1\nキャラクター造形：赤い鳥\n質感：紙');
  await openPanel(page, '参照画像を用意する');
  await openPanel(page, '参照画像の詳細設定');
  await openPanel(page, 'コピーする相談文を確認する');
  const preview = page.getByRole('textbox', { name: '参照画像の相談文の全文', exact: true });
  await expect(preview).not.toHaveValue(/正面・横向き/);
  await page.getByLabel('シリーズで中心に描くもの').selectOption('character');
  await expect(preview).toHaveValue(/質感：紙[\s\S]*キャラクター：赤い鳥[\s\S]*正面・横向き/);
  await page.getByRole('button', { name: '参照画像の相談文をコピーする' }).click();
  expect(await page.evaluate(() => window.clipboardValue)).toEqual(await preview.inputValue());
  const downloaded = page.waitForEvent('download');
  await page.getByRole('link', { name: '雛形を保存する' }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe('参照画像の雛形.png');
  const png = await readFile(await file.path());
  expect(png.subarray(0, 8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));
});

referenceTest('参照画像を作品のパネルから登録し、両方の保存画像と使用設定を詳細で管理できる', async ({ page }) => {
  await addSeries(page, 'スタンプ');
  await addWork(page);
  const mode = page.getByRole('combobox', { name: '使用する参照画像', exact: true });
  const panel = page.locator('#reference-registration');
  const primary = panel.locator('.reference-main-image');
  const first = primary.locator('section').nth(0);
  const second = primary.locator('section').nth(1);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGN47mPzHwAF/AJviMASPQAAAABJRU5ErkJggg==', 'base64');
  const upload = async (view, name) => {
    await view.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer: png });
    await expect(view.getByAltText('登録された参照画像')).toBeVisible();
  };
  await expect(panel.getByRole('heading', { name: 'この作品の参照画像', exact: true })).toBeVisible();
  await expect(mode).toBeHidden();
  await openPanel(page, '参照画像の詳細設定');
  await mode.selectOption('series');
  await upload(primary, 'series.png');
  await mode.selectOption('both');
  await upload(second, 'work.png');
  await expect(primary.getByAltText('登録された参照画像')).toHaveCount(2);
  await saved(page);
  await page.reload();
  await expect(first.getByAltText('登録された参照画像')).toBeVisible();
  await expect(second.getByAltText('登録された参照画像')).toBeVisible();
  await expect(mode).toBeHidden();
  await expect(primary.getByRole('heading')).toHaveText(['参照画像 1', '参照画像 2']);
  await upload(second, 'work-replacement.png');
  await expect(page.getByText('参照画像を保存しました。')).toBeVisible();
  await openPanel(page, '控えの保存');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'バックアップZIPを書き出す' }).click();
  const archive = await JSZip.loadAsync(await readFile(await (await download).path()));
  const data = JSON.parse(await archive.file('design.json').async('string'));
  expect(data.images.map(image => image.metadata.name)).toEqual(['series.png', 'work-replacement.png']);
  await page.getByRole('link', { name: '画像制作・画像を取り込む' }).click();
  await expect(first.getByAltText('登録された参照画像')).toBeVisible();
  await expect(second.getByAltText('登録された参照画像')).toBeVisible();
  await expect(mode).toBeHidden();
  await openPanel(page, '参照画像の詳細設定');
  await mode.selectOption('none');
  await expect(page.getByText(/今は制作に参照画像を使いません/)).toBeVisible();
});

test('旧JSONのセット設定は初回に反映し、シリーズ共通への補完は初期選択しない', async ({ page }) => {
  await addSeries(page, 'スタンプ');
  const seriesUrl = page.url();
  await addWork(page, '別の作品セット');
  await page.goto(seriesUrl);
  await addWork(page);
  const workUrl = page.url();
  const data = JSON.parse(await readFixture('sticker-8.json'));
  Object.assign(data.set, { protagonist: 'motif', referenceMode: 'series', referenceRole: 'character' });
  await importJSON(page, JSON.stringify(data));
  await expect(page.getByText(/他の 1 セットでも/)).toBeVisible();
  await expect(page.getByRole('checkbox', { name: '中心に描くもの — モチーフ主体' })).not.toBeChecked();
  await page.getByRole('checkbox', { name: /参照画像でそろえるもの — キャラクター/ }).check();
  await page.getByRole('button', { name: 'この内容で一括更新' }).click();
  await expect(page.getByText(/端末に保存しました/)).toBeVisible();
  await page.goto(workUrl);
  await openPanel(page, '参照画像の詳細設定');
  await expect(page.getByLabel('作品セットで中心に描くもの')).toHaveValue('motif');
  await page.goto(seriesUrl);
  await openPanel(page, '参照画像を用意する');
  await openPanel(page, '参照画像の詳細設定');
  await expect(page.getByLabel('シリーズで中心に描くもの')).toHaveValue('inherit');
  await expect(page.getByRole('combobox', { name: '参照画像でそろえるもの', exact: true })).toHaveValue('character');
});

test('途中の作品から別画風の相談文を1タップでコピーできる', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async value => { window.restyleCopied = value; } }
  }));
  await addSeries(page, 'スタンプ');
  await addWork(page);
  await openPanel(page, '各番号の設計を開く');
  await page.locator('.design-list a[href$="/design/001"]').click();
  await page.getByLabel('文言', { exact: true }).fill('ありがとう');
  await page.getByLabel('使用場面', { exact: true }).fill('お礼');
  await page.getByLabel('構図', { exact: true }).fill('手を振る');
  await page.getByRole('link', { name: '作品セットに戻る' }).click();
  const copy = page.getByRole('button', { name: 'この文言で別画風の相談文をコピー', exact: true });
  await expect(copy).toHaveCount(1);
  await copy.click();
  await expect.poll(() => page.evaluate(() => window.restyleCopied)).toContain('{"番号":"001","文言":"ありがとう","使用場面":"お礼","構図":"手を振る"}');
});

referenceTest('再取り込みで個数違いを止め、ファイルから選択した番号と共通設定だけを更新する', async ({ page }) => {
  referenceTest.setTimeout(90000);
  await page.goto('./');
  await page.getByRole('link', { name: 'バックアップZIPを読み込む' }).click();
  await page.getByLabel('制作室のバックアップZIPを選ぶ').setInputFiles(
    new URL('./fixtures/phase-4-sticker-8.zip', import.meta.url).pathname);
  await page.getByRole('button', { name: '確認した作品を複製復元する' }).click();
  const entry = page.getByRole('link', { name: '個別設計を再取り込み', exact: true });
  await expect(entry).toHaveCount(1);
  const snapshot = () => page.evaluate(async () => {
    const { repository, openDatabase } = await import('./js/db.mjs');
    const { designDocument } = await import('./js/design.mjs');
    const db = await openDatabase();
    try {
      const { series: [series], works: [work], images } = await repository(db).load();
      return { series, work, imageIds: images.map(image => image.id), json: designDocument(series, work, new Set(['001', '002'])) };
    } finally { db.close(); }
  });
  const before = await snapshot();
  const input = structuredClone(before.json);
  input.set.count = 16;
  await entry.click();
  const preview = page.getByRole('button', { name: '内容を確認', exact: true });
  await page.getByLabel('設計JSONの貼り付け').fill(JSON.stringify(input));
  await preview.click();
  await expect(page.getByRole('alert')).toContainText('現在の作品は 8 個、JSONは 16 個');
  await expect(page.getByRole('button', { name: 'この内容で一括更新' })).toHaveCount(0);
  expect(await snapshot()).toEqual(before);

  input.set.count = 8;
  input.series.style = '確認用の画風';
  input.series.rules = '反映しない共通ルール';
  input.emojis[0].phrase = '変更する文言';
  input.emojis[1].phrase = '反映しない文言';
  await page.getByLabel('設計JSONファイルを選ぶ').setInputFiles({
    name: 'update.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(input))
  });
  await expect(page.getByLabel('設計JSONの貼り付け')).toHaveValue(JSON.stringify(input));
  await preview.click();
  await expect(page.getByRole('button', { name: 'この内容で一括更新' })).toBeVisible();
  await expect(page.getByLabel('絵柄の反映方法')).toBeHidden();
  await openPanel(page, '差分一覧を開く');
  for (const number of ['001', '002']) {
    await page.getByText(number + ' の差分', { exact: false }).click();
    await expect(page.getByLabel(number + ' の設計を反映する')).toBeChecked();
  }
  await expect(page.getByText('変更後 — 変更する文言')).toBeVisible();
  await expect(page.getByLabel('絵柄の反映方法')).toHaveValue('apply');
  await page.getByLabel('その他の共通ルールの反映方法').selectOption('keep');
  await page.getByLabel('002 の設計を反映する').uncheck();
  await page.getByRole('button', { name: 'この内容で一括更新' }).click();
  await expect(page.getByText(/1件の個別設計を反映しました。.*端末に保存しました。/)).toBeVisible();
  const after = await snapshot();
  expect(after.work.publication).toEqual(before.work.publication);
  expect(after.imageIds).toEqual(before.imageIds);
  expect(after.series.imageIds).toEqual(before.series.imageIds);
  expect(after.work.designs[0]).toMatchObject({
    phrase: '変更する文言', imageId: before.work.designs[0].imageId, imageProduction: before.work.designs[0].imageProduction
  });
  expect(after.work.designs[1]).toEqual(before.work.designs[1]);
  expect(after.series.settings).toEqual({ ...before.series.settings, style: '確認用の画風' });
});
