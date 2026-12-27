import { fetchPublic, plain, valid, validateQuery } from './public-search.mjs';
import { publicAddress } from './web-address.mjs';

const clean = (s) => typeof s === 'string' ? plain(s, 120) : '';
function record(item) {
  const id = item?.DOI;
  if (typeof id !== 'string' || !/^10\.\d{4,9}\/[a-z0-9_./()-]+$/i.test(id)) return null;
  const url = publicAddress('https://doi.org/' + id);
  const title = clean(item.title?.[0]);
  if (!title || !url) return null;
  const names = (item.author ?? []).slice(0, 3).map((author) => clean(author.name) ||
    [clean(author.given), clean(author.family)].filter(Boolean).join(' '));
  const year = item.published?.['date-parts']?.[0]?.[0];
  const isbn = (item.ISBN ?? []).find((code) => /^[\dX-]{10,18}$/i.test(code));
  const parts = [names.filter(Boolean).join('、'), Number.isInteger(year) && year, clean(item.publisher), isbn && 'ISBN ' + isbn];
  return { kind: 'bibliography', id, url, title, date: null, summary: plain(parts.filter(Boolean).join(' · '), 500) };
}

// Book metadata only. A DOI is a reference for the reader, never an instruction
// to follow a redirect or to treat a bibliographic result as the original work.
export function findBooks(query, options) {
  const params = new URLSearchParams({
    'query.bibliographic': validateQuery(query), filter: 'type:book', rows: '5', select: 'DOI,title,author,publisher,published,ISBN,type',
  });
  return fetchPublic('https://api.crossref.org/works?' + params, options, (raw) => {
    const { status, message } = JSON.parse(raw);
    valid(status === 'ok' && Array.isArray(message?.items));
    return message.items.slice(0, 5).map(record).filter(Boolean);
  });
}
