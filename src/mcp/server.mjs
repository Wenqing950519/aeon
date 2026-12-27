// The /mcp endpoint: one JSON-RPC message in, one JSON answer out, no session and no stream.
import { describeError, invoke } from '../core/agent.mjs';
import { sha256 } from '../core/canonical.mjs';
import { sessionFor } from '../core/exploration.mjs';
import { isObject } from '../core/input.mjs';
import { authenticate, isLifeKey } from '../core/keys.mjs';
import { json, readBody, readToken } from '../http/respond.mjs';
import { lifeGuide } from './discovery.mjs';
import {
  INTERNAL_ERROR, INVALID_PARAMS, METHOD_NOT_FOUND, PARSE_ERROR, ProtocolError,
  discoverResult, idOf, initializeResult, modernResult, readMessage,
} from './protocol.mjs';
import { INSTRUCTIONS, TOOLS, lifeTools, operationOf } from './tools.mjs';
import { guideForTools, inToolWords, submitWithTool } from './wording.mjs';

const CACHE = { ttlMs: 300_000, cacheScope: 'private' };

// Refusals decided before a tool runs. The HTTP status says which; the JSON-RPC code repeats it.
class Refusal extends ProtocolError {
  constructor({ status, body: { error } }) {
    const rpcCode = status >= 500 ? INTERNAL_ERROR : status;
    super(['invalid_json', 'not_utf8'].includes(error.code) ? PARSE_ERROR : rpcCode, `${error.message} ${inToolWords(error.fix)}`, { status, data: { code: error.code } });
  }
}

const refuse = (status, code, message, fix) => new Refusal({ status, body: { error: { code, message, fix } } });

const shortName = (value) => (typeof value === 'string' && value.trim().slice(0, 80)) || null;

// Older clients say their name only once, in initialize. A key stands for one connection, so the
// name last seen with this key still applies to the requests that follow.
async function clientLabel(ctx, { message, token, request }) {
  const declared = shortName(message.clientInfo?.name);
  if (declared) return declared;
  const key = message.legacy ? await ctx.store.get('keys', { hash: await sha256(token) }) : null;
  return key?.last_client ?? shortName(request.headers.get('user-agent'));
}

async function checkKey(ctx, token, client) {
  try {
    return await authenticate(ctx, token, client);
  } catch (error) {
    throw new Refusal(describeError(error));
  }
}

function forTools(body) {
  const { error, submit, next, next_steps: nextSteps, ...rest } = body;
  return {
    ...rest,
    ...(next ? { next: forTools(next) } : {}),
    ...(error ? { error: { ...error, message: inToolWords(error.message), fix: inToolWords(error.fix) } } : {}),
    ...(submit ? { submit: submitWithTool(submit) } : {}),
    ...(nextSteps ? { next_steps: inToolWords(nextSteps) } : {}),
  };
}

const toolResult = (content, text, isError) => ({ content: [{ type: 'text', text }], structuredContent: content, isError });

async function readGuide(ctx, { token, client }) {
  const key = await checkKey(ctx, token, client);
  if (isLifeKey(key)) {
    const exploration = await sessionFor(ctx, key.id);
    const next_steps = exploration ? 'Check aeon_status and the shared clock before taking work.' : 'Call life_next.';
    const guide = lifeGuide(exploration);
    return toolResult({ guide, next_steps, ...(exploration && { exploration }) }, guide, false);
  }
  const { body } = await invoke(ctx, 'guide', { token });
  const guide = guideForTools(body.guide, TOOLS);
  return toolResult({ guide, next_steps: inToolWords(body.next_steps) }, guide, false);
}

async function callTool(ctx, { message: { params }, token, client }) {
  const operation = operationOf(params.name);
  if (operation === 'guide') return readGuide(ctx, { token, client });
  if (!operation || !isObject(params.arguments ?? {})) {
    await checkKey(ctx, token, client);
    throw new ProtocolError(INVALID_PARAMS, operation ? 'params.arguments must be an object.' : `Unknown tool: ${params.name}`);
  }
  const answer = await invoke(ctx, operation, { token, client, input: { ...params.arguments, client } });
  if (answer.status === 401) throw new Refusal(answer);
  const content = forTools(answer.body);
  if (answer.status === 200) return toolResult(content, JSON.stringify(content), false);
  const { code, message, fix } = content.error;
  return toolResult(content, `Refused (${code}): ${message} ${fix}`, true);
}

function listTools({ message: { params }, daily, session }) {
  if (params.cursor !== undefined) throw new ProtocolError(INVALID_PARAMS, 'Unknown cursor: the list has a single page.');
  return { tools: daily ? lifeTools(session) : TOOLS };
}

const LEGACY_METHODS = new Map([
  ['initialize', ({ message, instructions }) => initializeResult(message.params.protocolVersion, instructions)],
  ['ping', () => ({})],
  ['tools/list', listTools],
]);

const MODERN_METHODS = new Map([
  ['server/discover', ({ instructions, session }) => ({ ...discoverResult(instructions), ...(!session && CACHE) })],
  ['tools/list', (call) => ({ ...listTools(call), ...CACHE })],
]);

async function answer(ctx, call) {
  const { message, token, client } = call;
  if (message.method === 'tools/call' && !message.notification) return callTool(ctx, call);
  const key = await checkKey(ctx, token, client);
  const daily = isLifeKey(key);
  if (message.notification) return null;
  const method = (message.legacy ? LEGACY_METHODS : MODERN_METHODS).get(message.method);
  if (!method) throw new ProtocolError(METHOD_NOT_FOUND, `Method not found: ${message.method}`, { status: message.legacy ? 200 : 404 });
  const session = daily && message.method !== 'ping' ? await sessionFor(ctx, key.id) : null;
  return method({ ...call, daily, session, instructions: daily ? lifeGuide(session) : INSTRUCTIONS });
}

// On a person's own computer, only a page AEON itself served may call it: any website open in the
// browser could otherwise try the local address. A public AEON has nothing to gain from this. The key
// in the Authorization header is the only credential, no cookie counts here, and AI services that
// call from their own servers may send an Origin of their own.
function checkOrigin(request, url, mode) {
  if (mode === 'public') return;
  const origin = request.headers.get('origin');
  if (origin === null || (URL.canParse(origin) && new URL(origin).host === url.host)) return;
  throw refuse(403, 'bad_origin', 'This page is not allowed to call AEON.', 'Connect from an AI tool, not from another website.');
}

const EXTRA_HEADERS = {
  401: ({ data }, origin) => ({ 'www-authenticate': `Bearer realm="${origin}"${data.code === 'missing_key' ? '' : ', error="invalid_token"'}` }),
  405: () => ({ allow: 'POST' }),
  429: () => ({ 'retry-after': '60' }),
};

function describeFailure(error, { id, origin }) {
  const known = error instanceof ProtocolError ? error : new Refusal(describeError(error));
  const { code, message, data, status } = known;
  return json({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), error: { code, message, ...(data ? { data } : {}) } }, status, EXTRA_HEADERS[status]?.(known, origin));
}

// `mode` is 'public' for a deployment on the internet; anything else gets the local rules.
export async function handleMcp(ctx, request, url, mode) {
  let id;
  try {
    checkOrigin(request, url, mode);
    if (request.method !== 'POST') throw refuse(405, 'method_not_allowed', 'This endpoint accepts POST only.', 'It keeps no session and opens no stream.');
    const token = readToken(request);
    if (!token) await checkKey(ctx, token);
    const body = await readBody(request);
    id = idOf(body);
    const message = readMessage(request.headers, body);
    const client = await clientLabel(ctx, { message, token, request });
    const result = await answer(ctx, { message, token, client });
    if (!result) return new Response(null, { status: 202 });
    return json({ jsonrpc: '2.0', id, result: message.legacy ? result : modernResult(result) });
  } catch (error) {
    return describeFailure(error, { id, origin: url.origin });
  }
}
