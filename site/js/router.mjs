export const routes = {
  home: '#/', series: type => '#/' + type, detail: row => '#/' + row.type + '/' + row.id,
  work: row => '#/' + row.type + '/' + row.seriesId + '/' + row.id,
  all: '#/works', restore: '#/restore', diagnostics: '#/diagnostics'
};
export function readRoute() {
  const [path, query] = location.hash.split('?');
  const parts = path.replace(/^#\/?/, '').split('/');
  const [page, seriesId, workId] = parts;
  if (parts.length > 3) return { page: 'missing' };
  if (['emoji', 'sticker'].includes(page)) return { page: workId ? 'work' : seriesId ? 'detail' : 'series', type: page, seriesId, workId, confirmDelete: query === 'delete' };
  if (parts.length === 1 && ['', 'works', 'restore', 'diagnostics'].includes(page)) return { page: page || 'home' };
  return { page: 'missing' };
}
