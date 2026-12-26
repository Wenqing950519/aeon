// Small helpers for reading requests and writing responses.
import { AeonError } from '../core/errors.mjs';
import { isObject } from '../core/input.mjs';

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

export const plain = (status, text) => new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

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

// Counts the bytes as they arrive and stops at the limit, because a sender may leave out the length.
async function readTextUpTo(request, limit) {
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw new AeonError('too_large');
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new AeonError('too_large');
    }
    text += decoder.decode(part.value, { stream: true });
  }
  return text + decoder.decode();
}

// An empty body counts as {}.
export async function readBody(request, limit) {
  const text = await readTextUpTo(request, limit);
  if (!text.trim()) return {};
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new AeonError('invalid_json', { cause: error });
  }
  if (!isObject(body)) throw new AeonError('invalid_json');
  return body;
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
