// The admin API client. Every failure becomes an ApiError whose message can be shown as it is.
import { isOwnComputer } from './address.mjs';
import { spaceId } from './space.mjs';

const UNREACHABLE = `連不上紀元。${isOwnComputer(location.hostname) ? '請確認紀元的程式還開著' : '請確認網路有通'}，畫面會自動重新連線。`;
const UNREADABLE = '紀元回了看不懂的內容。請重新整理頁面再試一次。';
const NOT_DONE = '剛才要先登入，所以還沒有做。請再按一次。';

// What the sign-in itself asks, while everything else waits behind it.
const DOOR = '/api/admin/';

// `more`: what a refusal brings along so that a person can choose what to do.
class ApiError extends Error {
  constructor(code, message, { cause, ...more } = {}) {
    super(message, { cause });
    Object.assign(this, { code, ...more });
  }
}

let whole = {};
let inFront; // settles once no other screen stands in front of the page

// { error code: handler }. These refusals concern the whole page, not the one request that met them. A handler
// resolves once the page may go on, and never when another screen has taken its place.
export const onWholePageRefusal = (handlers) => { whole = handlers; };

export const isAbort = (error) => error.name === 'AbortError';

// The pages ask for the same things every few seconds. The last answers stay here with their tags, so AEON only sends
// what is new. Kept as text: a page may change what it was given.
const UNCHANGED = 304;
const LAST_ANSWERS = 24;
const answers = new Map();

function keep(path, answer) {
  answers.delete(path);
  answers.set(path, answer);
  if (answers.size > LAST_ANSWERS) answers.delete(answers.keys().next().value);
}

// known: the answer the request already had. Another request may have pushed it out meanwhile.
async function readAnswer(path, response, known) {
  const text = response.status === UNCHANGED ? known.text : await response.text();
  const tag = response.headers.get('etag');
  if (tag) keep(path, { tag, text });
  return JSON.parse(text);
}

// null: it broke off on the way.
const readFile = (response) => response.blob().catch(() => null);

function messageOf(method, known, body) {
  if (method === 'GET') return { headers: known ? { 'if-none-match': known.tag } : {} };
  return { headers: { 'content-type': 'application/json', 'x-aeon': '1' }, body: body instanceof Blob ? body : JSON.stringify(body ?? {}) };
}

// asFile: the answer is something to keep, not to read. isAgain: the page had to wait, and this is the second try.
async function request(method, path, { body, signal, asFile, isAgain } = {}) {
  const known = method === 'GET' ? answers.get(path) : null;
  let response;
  try {
    const message = messageOf(method, known, body);
    message.headers['x-aeon-space'] = spaceId;
    response = await fetch(path, { method, signal, cache: 'no-store', ...message });
  } catch (cause) {
    if (isAbort(cause)) throw cause;
    throw new ApiError('unreachable', UNREACHABLE, { cause });
  }
  let data;
  try {
    data = asFile && response.ok ? await readFile(response) : await readAnswer(path, response, known);
  } catch (cause) {
    if (isAbort(cause)) throw cause;
    throw new ApiError('unreadable', UNREADABLE, { cause });
  }
  const handler = !isAgain && whole[data?.error?.code];
  if (handler) {
    inFront = handler();
    await inFront;
    // Whoever signs in may be somebody else, or may have done it in another tab meanwhile. A command waits for a hand.
    if (method !== 'GET') throw new ApiError('not_done', NOT_DONE);
    return request(method, path, { signal, asFile, isAgain: true });
  }
  // Still on its way when the other screen came up: it could open a window on top of that.
  if (!path.startsWith(DOOR)) await inFront;
  if (!response.ok && response.status !== UNCHANGED) {
    const { code = 'unknown', message = UNREADABLE, ...more } = data.error ?? {};
    throw new ApiError(code, message, more);
  }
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
  // Resolves to a Blob, or to null when it broke off on the way.
  download: (path) => request('GET', `/api${path}`, { asFile: true }),
  // body: anything JSON can hold, or a file that holds JSON.
  post: (path, body) => request('POST', `/api${path}`, { body }),
  patch: (path, body) => request('PATCH', `/api${path}`, { body }),
};
