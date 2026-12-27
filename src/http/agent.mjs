// HTTP transport for the agent API. All behaviour lives in core/agent.mjs.
import { describeError, invoke } from '../core/agent.mjs';
import { json, matchRoute, plain, readBody, readToken } from './respond.mjs';

export const AGENT_ROUTES = [
  ['GET', '/agent/v1/status', 'status'],
  ['GET', '/agent/v1/guide', 'guide'],
  ...['connect', 'next', 'act', 'report', 'lesson', 'release', 'alert', 'life_next', 'life_prepare', 'life_commit', 'life_yield']
    .map((operation) => ['POST', `/agent/v1/${operation}`, operation]),
];

const LONGEST_CONNECT = 4 * 1024;

// Whoever has no key is turned away whatever they sent, so nothing of it is read.
function readInput(request, operation, token) {
  if (operation === 'connect') return readBody(request, { limit: LONGEST_CONNECT });
  return token && request.method === 'POST' ? readBody(request) : {};
}

export async function handleAgent(ctx, request, url) {
  try {
    const { handler: operation } = matchRoute(AGENT_ROUTES, request.method, url.pathname);
    const token = readToken(request);
    const input = await readInput(request, operation, token);
    const { status, body } = await invoke(ctx, operation, { token, client: request.headers.get('user-agent'), input });
    if (typeof body === 'string') return plain(status, body);
    return json(body, status, status === 429 ? { 'retry-after': '60' } : {});
  } catch (error) {
    const { status, body } = describeError(error);
    return json(body, status);
  }
}
