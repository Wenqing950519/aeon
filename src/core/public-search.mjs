// One anonymous request per explicit decision. Text returned by the service is
// untrusted evidence. Never follow a link or accept extra fields as instructions.
import { AeonError } from './errors.mjs';

export const SEARCH_ATTRIBUTION = Object.freeze({
  credit: 'Wikipedia contributors · plain-text excerpt, formatting removed and length limited',
  license: 'CC BY-SA 4.0',
  url: 'https://creativecommons.org/licenses/by-sa/4.0/',
});

const MAX_BYTES = 512 * 1024;
const MAX_WAIT = 6500;
const AGENT = 'AEON-Genesis/1.1 (https://github.com/Wenqing950519/aeon)';
const PRIVATE = /密碼|密码|口令|金鑰|密鑰|密钥|鑰匙|私鑰|私钥|設定碼|驗證碼|私人記憶|私人笔记|私人筆記|住址|身分證|身份证|信用卡|帳號|账号|電話號碼|手机号|localhost|bearer|authorization|password|passphrase|apikey|secret|cookie|token|private(?:key|memory)|onetimecode/iu;
const CODE = /[a-z0-9]{20}|(?:[a-z2-7]{5}[ -]){3}[a-z2-7]{5}|(?:\d[ ()-]*){7}/i;

function invalid(field, zh, en) {
  throw new AeonError('invalid_input', { field, zh, en });
}

// Only brief topic phrases. Reject links, addresses, operator syntax, credentials,
// control characters and multi-line pastes before passing any text to the service.
export function validateQuery(query) {
  const text = typeof query === 'string' && query.length <= 160
    ? query.normalize('NFKC').replace(/ +/g, ' ').replace(/^ | $/g, '') : '';
  const compact = text.replace(/[^\p{L}0-9]/gu, '');
  if (text.length > 80 || !/\p{L}/u.test(text) || /[^\p{L}\p{M}0-9 (),、?'’-]/u.test(text) || PRIVATE.test(compact) || CODE.test(text)) {
    invalid('query', '請只填 80 字以內的公開搜尋詞，勿含網址、私人資料或鑰匙。', 'must be a public topic of up to 80 characters without addresses, private data or credentials');
  }
  return text;
}

export function valid(condition) {
  if (!condition) throw new AeonError('search_unavailable');
}

// Cap actual decoded bytes even when the service omits Content-Length or compresses the response.
async function limitedBody(response, signal) {
  valid(response.status === 200 && !response.redirected && response.body);
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  valid(type === 'application/json');
  valid(Number(response.headers.get('content-length')) <= MAX_BYTES);
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let size = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      valid(size <= MAX_BYTES);
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export async function fetchPublic(url, { fetcher = fetch, timeout = MAX_WAIT, body }, collect) {
  valid(Number.isFinite(timeout) && timeout > 0);
  const controller = new AbortController();
  const { signal } = controller;
  let timer;
  const expired = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new AeonError('search_unavailable')), Math.min(timeout, MAX_WAIT));
  });
  try {
    // Never follow a Location or forward browser state to a search service.
    const response = await Promise.race([expired, fetcher(url, {
      method: body ? 'POST' : 'GET', ...(body && { body }), redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', signal,
      headers: { Accept: 'application/json', 'User-Agent': AGENT, ...(body && { 'Content-Type': 'application/json' }) },
    })]);
    if (response.status === 429) throw new AeonError('search_unavailable', { reason: 'rate_limited' });
    valid(!response.url || response.url === url);
    const raw = await Promise.race([expired, limitedBody(response, signal)]);
    return collect(raw);
  } catch (error) {
    controller.abort();
    if (error instanceof AeonError && error.details.reason === 'rate_limited') throw error;
    throw new AeonError('search_unavailable');
  } finally {
    clearTimeout(timer);
  }
}

async function request(params, { fetcher = fetch, language = 'zh', timeout = MAX_WAIT }, collect) {
  if (language !== 'zh' && language !== 'en') invalid('language', '請選中文或英文。', 'must be zh or en');
  const origin = 'https://' + language + '.wikipedia.org';
  const url = origin + '/w/api.php?' + new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params });
  return fetchPublic(url, { fetcher, timeout }, (raw) => {
    const result = JSON.parse(raw);
    valid(!result.error && !result.errors && result.query);
    return collect(result.query, origin);
  });
}

export function plain(value, max) {
  valid(typeof value === 'string');
  const text = value.replace(/<[^<>]*>/g, '').replace(/[<>]/g, '').replaceAll('&amp;', '&').replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'").replaceAll('&nbsp;', ' ').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return text.slice(0, max).replace(/[\ud800-\udbff]$/, '');
}

function source(page, date, origin) {
  valid(page.ns === 0 && !page.missing && !page.invalid && !page.redirect);
  valid(Number.isSafeInteger(page.pageid) && page.pageid > 0);
  valid(typeof date === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(date) && new Date(date).toISOString() === date.replace('Z', '.000Z'));
  const title = plain(page.title, 255);
  valid(title);
  const id = String(page.pageid);
  return { id, title, url: origin + '/?curid=' + id, date };
}

export async function publicSearch(query, options = {}) {
  const params = { list: 'search', srnamespace: '0', srlimit: '5', srprop: 'snippet|timestamp', srsearch: validateQuery(query) };
  return request(params, options, ({ search }, origin) => {
    valid(Array.isArray(search));
    const hits = [];
    for (const page of search) {
      valid(Number.isInteger(page.ns));
      if (page.ns !== 0) continue;
      hits.push({ ...source(page, page.timestamp, origin), summary: plain(page.snippet, 500) });
      if (hits.length === 5) break;
    }
    return hits;
  });
}

export async function publicArticle(id, options = {}) {
  if (typeof id !== 'string' || !/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))) {
    invalid('source', '請從搜尋結果選一篇文章。', 'must be a page id from the search results');
  }
  const params = { pageids: id, prop: 'extracts|revisions', explaintext: '1', exsectionformat: 'plain', rvprop: 'timestamp', rvlimit: '1' };
  return request(params, options, ({ pages }, origin) => {
    valid(Array.isArray(pages) && pages.length === 1);
    const [page] = pages;
    valid(String(page.pageid) === id && Array.isArray(page.revisions));
    const metadata = source(page, page.revisions[0].timestamp, origin);
    const text = plain(page.extract, 4500);
    valid(text);
    return { ...metadata, text };
  });
}
