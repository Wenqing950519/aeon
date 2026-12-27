// Only the configured endpoints can receive requests. A resident chooses a
// previously returned source by result id, never a transport or a direct URL.
import provider from '../../kit/retrieval.json' with { type: 'json' };
import { fetchPublic, plain, valid, validateQuery } from './public-search.mjs';
import { publicAddress } from './web-address.mjs';

const MAX_RESULTS = 5;

// Optional operator-managed capacity. Never pass the credential to a candidate,
// to a separate catalogue, or to a client, and never put it in a URL.
export function retrievalClient(credential, transport = fetch) {
  if (!credential) return transport;
  return (url, options) => {
    if (![provider.search, provider.open].includes(url) || options.method !== 'POST' || options.redirect !== 'manual') return transport(url, options);
    const headers = new Headers(options.headers);
    headers.set('Authorization', 'Bearer ' + credential);
    return transport(url, { ...options, headers });
  };
}

function request(url, args, options, parse) {
  const timeout = Math.min(5500, options.timeout ?? 5500);
  const body = JSON.stringify({ ...args, timeout });
  return fetchPublic(url, { ...options, body }, (raw) => {
    const result = JSON.parse(raw);
    valid(result.success === true && result.data);
    return parse(result.data);
  });
}

function dateOf(s) {
  const value = typeof s === 'string' && s.slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString().startsWith(value) ? value : null;
}

function entries(rows, domain) {
  valid(Array.isArray(rows));
  const hits = new Map();
  for (const row of rows) {
    const url = publicAddress(row?.url);
    if (!url || hits.has(url) || typeof row.title !== 'string') continue;
    const host = new URL(url).hostname;
    if (domain && host !== domain && !host.endsWith('.' + domain)) continue;
    const title = plain(row.title, 255);
    const summary = plain(row.description ?? '', 500);
    if (title) hits.set(url, { id: url, title, url, date: dateOf(row.publishedTime), summary });
    if (hits.size === MAX_RESULTS) break;
  }
  return [...hits.values()];
}

export async function searchWeb(query, options = {}) {
  const { domain, bibliography } = options;
  const topic = validateQuery(query);
  const phrase = domain ? topic + ' site:' + domain : bibliography ? topic + ' Z-Library bibliography author ISBN' : topic;
  const args = { query: phrase, limit: MAX_RESULTS, sources: ['web'] };
  return request(provider.search, args, options, ({ web }) => entries(web, domain));
}

function excerpt({ metadata, markdown }, expected) {
  valid(metadata?.statusCode === 200 && publicAddress(metadata.url) === expected);
  valid(!metadata.sourceURL || publicAddress(metadata.sourceURL) === expected);
  const title = plain(metadata.title || new URL(expected).hostname, 255);
  const text = plain(markdown, 4500);
  valid(title && text);
  return { id: expected, title, url: expected, date: dateOf(metadata.publishedTime), text };
}

export async function readWeb(hit, options = {}) {
  const url = publicAddress(hit.url);
  valid(url && url === hit.url);
  const args = { url, formats: ['markdown'], proxy: 'basic', onlyMainContent: true, skipTlsVerification: false, blockAds: true };
  return request(provider.open, args, options, (data) => excerpt(data, url));
}
