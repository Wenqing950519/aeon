// The admin API client. Every failure becomes an ApiError whose message can be shown as it is.
import { isOwnComputer } from './address.mjs';

const UNREACHABLE = `連不上紀元。${isOwnComputer(location.hostname) ? '請確認紀元的程式還開著' : '請確認網路有通'}，畫面會自動重新連線。`;
const UNREADABLE = '紀元回了看不懂的內容。請重新整理頁面再試一次。';

class ApiError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.code = code;
  }
}

let whole = {};

// { error code: handler }. These refusals concern the whole page, not the one request that met them.
export const onWholePageRefusal = (handlers) => { whole = handlers; };

export const isAbort = (error) => error.name === 'AbortError';

async function request(method, path, { body, signal } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      signal,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json', 'x-aeon': '1' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch (cause) {
    if (isAbort(cause)) throw cause;
    throw new ApiError('unreachable', UNREACHABLE, { cause });
  }
  let data;
  try {
    data = await response.json();
  } catch (cause) {
    if (isAbort(cause)) throw cause;
    throw new ApiError('unreadable', UNREADABLE, { cause });
  }
  const handler = whole[data.error?.code];
  if (handler) {
    handler();
    return new Promise(() => {}); // Another screen takes the place of the page, so nothing may act on this any more.
  }
  if (!response.ok) throw new ApiError(data.error?.code ?? 'unknown', data.error?.message ?? UNREADABLE);
  return data;
}

// Several callers at the same moment share one run of work().
export function shared(work) {
  let pending = null;
  return () => {
    pending ??= work().finally(() => { pending = null; });
    return pending;
  };
}

// api.get('/tasks', { query: { status: 'open' } }), api.post('/worlds/wld_1/pause', { reason })
export const api = {
  get(path, { query = {}, signal } = {}) {
    const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value != null && value !== ''));
    return request('GET', `/api${path}${search.size ? `?${search}` : ''}`, { signal });
  },
  post: (path, body) => request('POST', `/api${path}`, { body }),
  patch: (path, body) => request('PATCH', `/api${path}`, { body }),
};
