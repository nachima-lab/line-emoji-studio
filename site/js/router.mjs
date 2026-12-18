export const routes = {
  home: '#/', newWork: '#/new', series: type => '#/' + type, detail: row => '#/' + row.type + '/' + row.id,
  work: row => '#/' + row.type + '/' + row.seriesId + '/' + row.id,
  seriesReference: row => routes.detail(row) + '?reference',
  workReference: row => routes.work(row) + '?reference',
  workReferenceSettings: row => routes.work(row) + '?guide',
  item: (row, number) => routes.work(row) + '/design/' + number,
  import: row => routes.work(row) + '/import',
  export: row => routes.work(row) + '/export',
  production: row => routes.work(row) + '/production',
  sheet: (row, index, batch) => {
    const query = new URLSearchParams();
    if (index != null) query.set('sheet', index);
    if (batch != null) query.set('batch', batch);
    const search = query.toString();
    return routes.work(row) + '/sheet' + (search ? '?' + search : '');
  },
  lettering: (row, number) => routes.work(row) + '/lettering' + (number ? '/' + number : ''),
  loose: row => routes.work(row) + '/loose',
  review: row => routes.work(row) + '/review',
  image: (row, number) => routes.work(row) + '/image/' + number,
  consult: row => routes.work(row) + '/consult',
  schedule: '#/schedule',
  submission: row => routes.work(row) + '/submission',
  publication: row => routes.work(row) + '/publication',
  tags: row => routes.work(row) + '/tags',
  settings: '#/settings', all: '#/works', restore: '#/restore', diagnostics: '#/diagnostics'
};
export function readRoute() {
  const [path, query] = location.hash.split('?');
  const parts = path.replace(/^#\/?/, '').split('/');
  const [page, seriesId, workId, subpage, number] = parts;
  if (parts.length > 3) {
    if (['emoji', 'sticker'].includes(page) && seriesId && workId &&
      ((parts.length === 4 && ['import', 'export', 'production', 'sheet', 'loose', 'review', 'submission', 'publication', 'tags', 'consult', 'lettering'].includes(subpage)) ||
        (parts.length === 5 && ['design', 'image', 'lettering'].includes(subpage) && /^\d{3}$/.test(number)))) {
      return { page: subpage, type: page, seriesId, workId, number, query };
    }
    return { page: 'missing' };
  }
  if (['emoji', 'sticker'].includes(page)) return { page: workId ? 'work' : seriesId ? 'detail' : 'series', type: page, seriesId, workId, query, confirmDelete: query === 'delete' };
  if (parts.length === 1 && ['', 'works', 'restore', 'settings', 'diagnostics', 'schedule', 'new'].includes(page)) return { page: page || 'home' };
  return { page: 'missing' };
}
