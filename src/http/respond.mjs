// Small helpers for reading requests and writing responses.
import { AeonError } from '../core/errors.mjs';
import { asSeen, isObject } from '../core/input.mjs';

export const jsonText = (text, status, headers) =>
  new Response(text, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

export const json = (body, status = 200, headers = {}) => jsonText(JSON.stringify(body), status, headers);

// For an answer that is written while it is sent. texts: an async generator; it ends early when nobody listens any more.
export function streamed(texts) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async pull(controller) {
      const { value, done } = await texts.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
    cancel: () => texts.return(),
  });
  return jsonText(body, 200);
}

export const plain = (status, text) => new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

export const PAGE_SECURITY = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

// Every answer from a public address goes through here, the dashboard's own files included.
export function withPublicHeaders(response, path) {
  const headers = new Headers(response.headers);
  const added = { ...PAGE_SECURITY, 'x-robots-tag': 'noindex, nofollow', 'strict-transport-security': 'max-age=31536000' };
  for (const [name, value] of Object.entries(added)) headers.set(name, value);
  if (path === '/mcp' || path.startsWith('/api/') || path.startsWith('/agent/')) headers.set('cache-control', 'no-store');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// The key in Authorization: Bearer <key>, or ''.
export const readToken = (request) => /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';

// The longest ordinary request. A report of 100,000 Chinese characters fits even when a client writes each one as \uXXXX.
export const MAX_REQUEST = 1024 * 1024;

// What was sent, bit by bit. Counts the bytes as they arrive and stops at the limit, because a sender may leave out the
// length.
async function* readUpTo(request, limit) {
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw new AeonError('too_large');
  if (!request.body) return;
  const reader = request.body.getReader();
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new AeonError('too_large');
    }
    yield part.value;
  }
}

export async function readBytes(request, limit) {
  const parts = [];
  for await (const part of readUpTo(request, limit)) parts.push(part);
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

// Text in another encoding would come out as garbage without anybody noticing, so it is refused.
async function readTextUpTo(request, limit) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const decode = (...bytes) => {
    try {
      return decoder.decode(...bytes);
    } catch (error) {
      throw new AeonError('not_utf8', { cause: error });
    }
  };
  let size = 0;
  let text = '';
  for await (const part of readUpTo(request, limit)) {
    size += part.byteLength;
    text += decode(part, { stream: true });
  }
  return { text: text + decode(), size };
}

const MOST_AROUND = 1024;

// An empty body counts as {}. asItIs: for a backup, which brings back whatever was there, and for a password.
// around: for a body that holds a file and little else. Says how many bytes that is, because the limit is for the file.
export async function readBody(request, { limit = MAX_REQUEST, asItIs = false, around } = {}) {
  const { text, size } = await readTextUpTo(request, around ? limit + MOST_AROUND : limit);
  if (!text.trim()) return {};
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new AeonError('invalid_json', { cause: error });
  }
  if (!isObject(body)) throw new AeonError('invalid_json');
  if (around && size - around(body) > limit) throw new AeonError('too_large');
  return asItIs ? body : asSeen(body);
}

// Finds the entry for a path in [[method, '/pattern/:param', handler], ...].
export function matchRoute(routes, method, path) {
  const parts = path.split('/');
  const onPath = routes.map(([verb, pattern, handler]) => {
    const wanted = pattern.split('/');
    if (wanted.length !== parts.length || !wanted.every((part, index) => part.startsWith(':') || part === parts[index])) return null;
    const params = wanted.flatMap((part, index) => (part.startsWith(':') ? [decodeURIComponent(parts[index])] : []));
    return { verb, handler, params };
  }).filter(Boolean);
  if (!onPath.length) throw new AeonError('unknown_route');
  const route = onPath.find(({ verb }) => verb === method);
  if (!route) throw new AeonError('method_not_allowed');
  return route;
}
