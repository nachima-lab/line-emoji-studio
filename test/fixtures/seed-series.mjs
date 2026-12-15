export async function seedSeries(page, type, settings) {
  await page.goto('./');
  await page.locator('main h1').waitFor();
  const id = await page.evaluate(async ({ type, settings }) => {
    const { createSeries } = await import('./js/model.mjs');
    const { openDatabase, repository } = await import('./js/db.mjs');
    const series = createSeries(type, settings);
    const db = await openDatabase();
    try {
      await repository(db).commit({ series: [series] });
      return series.id;
    } finally {
      db.close();
    }
  }, { type, settings });
  await page.goto('./#/' + type + '/' + id);
  await page.reload();
  await page.getByRole('heading', { name: settings.name, exact: true }).waitFor();
}
