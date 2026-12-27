// The whole of AEON as one function: handle(Request) -> Response.
//   ctx           from core/aeon.mjs createAeon()
//   readGlossary  () -> Markdown text of docs/glossary.md
//   readGuide     () -> Markdown text of docs/guide.md
//   readKit       (file name) -> text of a file in kit/; without it /kit/ answers 404
//   mode          'local' (default) or 'public'
//   limits        optional: how large a backup may be that is brought in, see core/restore.mjs
// Local mode:
//   isAdmin       (Request) -> boolean, decided by the deployment, which checks for loopback
// Public mode, where the admin signs in:
//   publicHost    the only host that is served, for example 'aeon.example.com'; over https only,
//                 unless it is this computer itself
//   secrets       { sessionKey, setupCode }, two different texts of at least 32 characters
//   clientAddress (Request) -> the caller's IP address
//   limiter       optional { async check(caller) -> true while the caller may go on }
// Returns null for paths it does not own, so the caller can serve files or add other endpoints. In
// public mode that is only GET or HEAD of "/" and of names with an extension. The caller must answer
// 404 when there is no such file, and send files through withPublicHeaders() in respond.mjs.
import { checkSecrets, isSignedIn, isTooNoisy, readSessions, wasSignedOut } from '../core/admin-auth.mjs';
import { describeError } from '../core/agent.mjs';
import { isWorkingKey } from '../core/keys.mjs';
import { forConnection } from '../core/spaces.mjs';
import { handleKit } from '../mcp/kit.mjs';
import { handleMcp } from '../mcp/server.mjs';
import { handleAdmin } from './admin.mjs';
import { handleAgent } from './agent.mjs';
import { json, plain, readToken, withPublicHeaders } from './respond.mjs';

const agentPath = (path) => path === '/mcp' || path.startsWith('/agent/');

async function agentRequest(options, request, url) {
  try {
    // One-time codes are resolved after the body is parsed by connect().
    const token = readToken(request);
    const ctx = url.pathname === '/agent/v1/connect' ? options.ctx : await forConnection(options.ctx, 'hash', token);
    if (options.mode === 'public' && await isNoisyStranger({ ...options, ctx }, request)) {
      return json({ error: TOO_NOISY, next_steps: TOO_NOISY.fix }, 429, { 'retry-after': '60' });
    }
    if (url.pathname === '/mcp') return await handleMcp(ctx, request, url, options.mode);
    return await handleAgent(ctx, request, url);
  } catch (error) {
    const { status, body } = describeError(error);
    return json(body, status);
  }
}

async function route(options, request, url) {
  if (agentPath(url.pathname)) return agentRequest(options, request, url);
  if (url.pathname.startsWith('/api/')) return handleAdmin(options, request, url);
  if (url.pathname.startsWith('/kit/')) return handleKit(options.readKit, request, url);
  return null;
}

// No segment may start with a dot, which leaves out /.well-known/.
const FILE = /^\/(?:(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.\w+)?$/;

const mayBeFile = (request, url) => ['GET', 'HEAD'].includes(request.method) && FILE.test(url.pathname);

const TOO_NOISY = {
  code: 'rate_limited', message: 'Too many requests without a valid key from this address in one minute.',
  fix: 'Wait a minute. Then send a valid key in the header Authorization: Bearer <key>.',
};

// Every request without a working key counts, whatever its answer will be. A working key never does, so
// strangers cannot lock out someone who shares their address. Asked before anything is done: a request
// that is turned away must not have used up a one-time code.
const isNoisyStranger = async (options, request) =>
  !(await isWorkingKey(options.ctx, readToken(request))) && isTooNoisy(options, options.clientAddress(request));

const LOOPBACK = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/;

const HTTPS_NEEDED = {
  code: 'https_needed', message: '請改用 https:// 開頭的網址。 Use https:// for this address.',
  fix: 'Send the request to the same address with https://.',
};

// Only pages are sent on. A program may drop its key when redirected, and should be told instead.
function refusePlainHttp(request, url) {
  if (/^\/(?:api|agent|kit)\/|^\/mcp$/.test(url.pathname)) return json({ error: HTTPS_NEEDED, next_steps: HTTPS_NEEDED.fix }, 403);
  if (!mayBeFile(request, url)) return plain(404, '找不到這個頁面。');
  return new Response(null, { status: 308, headers: { location: `https://${url.host}${url.pathname}${url.search}` } });
}

async function answerPublic(options, request, url) {
  if (url.host !== options.publicHost) return plain(403, 'This address is not served here.');
  if (url.protocol !== 'https:' && !LOOPBACK.test(url.host)) return refusePlainHttp(request, url);
  return await route(options, request, url) ?? (mayBeFile(request, url) ? null : plain(404, '找不到這個頁面。'));
}

function createPublicHandler(options) {
  checkSecrets(options.secrets);
  if (!options.publicHost || typeof options.clientAddress !== 'function') throw new Error('Public mode needs publicHost and clientAddress.');
  const auth = { ctx: options.ctx, secrets: options.secrets };
  const sessionsOf = (request) => readSessions(request.headers.get('cookie'), request.url.startsWith('https:'));
  const settled = { ...options, auth, isAdmin: (request) => isSignedIn(auth, sessionsOf(request)), wasSignedOut: (request) => wasSignedOut(auth, sessionsOf(request)) };
  return async function handle(request) {
    const url = new URL(request.url);
    let response;
    try {
      response = await answerPublic(settled, request, url);
    } catch (error) {
      const { status, body } = describeError(error);
      response = json(body, status);
    }
    return response && withPublicHeaders(response, url.pathname);
  };
}

export function createHandler(options) {
  const { mode = 'local' } = options;
  if (mode === 'public') return createPublicHandler(options);
  if (mode !== 'local') throw new Error(`Unknown mode "${mode}": use "local" or "public".`);
  return async (request) => {
    const url = new URL(request.url);
    // Whoever runs this checked the Host. The request line may still name another address, whose pages would then pass for AEON's own.
    if ((request.headers.get('host') ?? url.host) !== url.host) return plain(403, 'Local access only.');
    return route({ ...options, auth: null }, request, url);
  };
}
