// HTTP transport for the agent API. All behaviour lives in core/agent.mjs.
import { describeError, invoke } from '../core/agent.mjs';
import { json, matchRoute, readBody, readToken } from './respond.mjs';

const MAX_BODY = 256 * 1024;

export const AGENT_ROUTES = [
  ['GET', '/agent/v1/status', 'status'],
  ['GET', '/agent/v1/guide', 'guide'],
  ...['next', 'act', 'report', 'lesson', 'release', 'alert'].map((operation) => ['POST', `/agent/v1/${operation}`, operation]),
];

export async function handleAgent(ctx, request, url) {
  try {
    const { handler: operation } = matchRoute(AGENT_ROUTES, request.method, url.pathname);
    const input = request.method === 'POST' ? await readBody(request, MAX_BODY) : {};
    const { status, body } = await invoke(ctx, operation, { token: readToken(request), client: request.headers.get('user-agent'), input });
    return json(body, status, status === 429 ? { 'retry-after': '60' } : {});
  } catch (error) {
    const { status, body } = describeError(error);
    return json(body, status);
  }
}
