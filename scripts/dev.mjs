// Local server: node:http around the fetch-style handler, plus the static files in public/.
//   node scripts/dev.mjs [--open]      AEON_PORT (default 8800, or the next free one), AEON_DATA (default .local)
// AEON_MODE=public tries out the sign-in of a public address on this computer. It needs
// AEON_SESSION_KEY and AEON_SETUP_CODE, two different texts of at least 32 characters.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { keepDailyCopy } from '../src/core/copies.mjs';
import { settleExplorations } from '../src/core/exploration.mjs';
import { dailySpace } from '../src/core/spaces.mjs';
import { retrievalClient } from '../src/core/web-search.mjs';
import { createHandler } from '../src/http/handler.mjs';
import { PAGE_SECURITY, plain, withPublicHeaders } from '../src/http/respond.mjs';
import { findAddress } from './address.mjs';
import { openOrRescue } from './local.mjs';

const USUAL_PORT = 8800;
const TEXT = {
  running: (at) => `AEON｜紀元已經開著了：${at}/`,
  taken: (at) => `${at} 被別的程式占用了，紀元沒有啟動。請先關掉那個程式，或把 AEON_PORT 設成別的號碼。`,
  started: (at) => `AEON｜紀元已啟動：${at}/\n這個視窗開著，紀元才會運作。要停止就關掉這個視窗，資料都會留著。`,
  moved: (at) => `平常的網址 http://127.0.0.1:${USUAL_PORT}/ 被別的程式占用，這次改用 ${at}/。之前接上的 AI 要用新的網址重新接。`,
};

const wantsBrowser = process.argv.includes('--open');
const { port, state } = await findAddress({ chosen: Number(process.env.AEON_PORT), usual: USUAL_PORT });
const origin = `http://127.0.0.1:${port}`;

function openBrowser() {
  spawn('cmd', ['/c', 'start', '', `${origin}/`], { stdio: 'ignore', detached: true }).unref();
}

if (state !== 'free') {
  console.log(TEXT[state](origin));
  if (state === 'running' && wantsBrowser) openBrowser();
  process.exit(state === 'running' ? 0 : 1);
}

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDirectory = path.join(root, 'public');
const LOOPBACK = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
const TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
};
const SECURITY = { 'cache-control': 'no-store', ...PAGE_SECURITY };
const mode = process.env.AEON_MODE || 'local';

const HOUR = 3_600_000;
const MB = 1024 * 1024;
// How large a backup may be, see src/core/restore.mjs. Here only the room on the disk limits one that comes in parts. One
// that has to come at once is held in memory several times over.
const LIMITS = { largest: null, whole: 256 * MB, part: 8 * MB, rows: 50_000 };
const LARGEST_BODY = LIMITS.whole + MB;
const SETTLED_IN = 5_000; // The first page comes before the first copy.

async function ask(question) {
  const line = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await line.question(question);
  line.close();
  return answer;
}

const base = await openOrRescue({ say: (text) => console.error(text), ask: process.stdin.isTTY ? ask : null });
if (!base) process.exit(1);

const handle = createHandler({
  ctx: { ...base.ctx, fetcher: retrievalClient(process.env.AEON_SEARCH_KEY) },
  // The server listens on 127.0.0.1 only and the Host is checked below, so every caller is local.
  isAdmin: () => true,
  mode,
  publicHost: `127.0.0.1:${port}`,
  secrets: { sessionKey: process.env.AEON_SESSION_KEY, setupCode: process.env.AEON_SETUP_CODE },
  clientAddress: () => '127.0.0.1',
  readGlossary: () => readFile(path.join(root, 'docs', 'glossary.md'), 'utf8'),
  readGuide: () => readFile(path.join(root, 'docs', 'guide.md'), 'utf8'),
  readKit: (name) => readFile(path.join(root, 'kit', name), 'utf8'),
  limits: LIMITS,
});

async function serveFile(pathname) {
  const file = path.normalize(path.join(publicDirectory, decodeURIComponent(pathname === '/' ? '/index.html' : pathname)));
  const type = TYPES[path.extname(file)];
  if (!file.startsWith(publicDirectory + path.sep) || !type) return plain(404, '找不到這個頁面。');
  try {
    const contentType = type === 'application/octet-stream' ? type : `${type}; charset=utf-8`;
    return new Response(await readFile(file), { headers: { 'content-type': contentType } });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return plain(404, '找不到這個頁面。');
    throw error;
  }
}

// Reads the request to its end even when it is too large. Answering before the sender has finished
// makes many clients see a broken connection instead of the refusal.
async function readAll(incoming) {
  const chunks = [];
  let size = 0;
  for await (const chunk of incoming) {
    size += chunk.length;
    if (size <= LARGEST_BODY) chunks.push(chunk);
  }
  return { size, body: size <= LARGEST_BODY ? Buffer.concat(chunks) : null };
}

// Another address, or a page of somebody else that sends something. Nothing of it is taken in, or a few of them could fill the memory.
const isStranger = ({ method, headers }) => !LOOPBACK.has(headers.host) || (headers['sec-fetch-site'] === 'cross-site' && !['GET', 'HEAD'].includes(method));

async function answer(incoming) {
  if (isStranger(incoming)) return plain(403, 'Local access only.');
  const { size, body } = await readAll(incoming);
  const { method } = incoming;
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const request = new Request(new URL(incoming.url, `http://${incoming.headers.host}`), {
    method, headers: { ...incoming.headers, ...(hasBody ? { 'content-length': String(size) } : {}) }, ...(hasBody ? { body } : {}),
  });
  const { pathname } = new URL(request.url);
  const response = await handle(request) ?? (hasBody ? plain(405, 'Method not allowed.') : await serveFile(pathname));
  return mode === 'public' ? withPublicHeaders(response, pathname) : response;
}

const server = createServer(async (incoming, outgoing) => {
  let response;
  try {
    response = await answer(incoming);
  } catch (error) {
    console.error(error);
    response = plain(500, 'Unexpected error.');
  }
  outgoing.writeHead(response.status, { ...Object.fromEntries(response.headers), ...SECURITY });
  // Sent as it comes, because a whole backup can be large. When it breaks off, so does the connection.
  if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing).catch((error) => console.error(error.message));
  else outgoing.end();
});

// Somebody took the port in the moment since it was found free.
server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(TEXT.taken(origin));
  base.close();
  process.exitCode = 1;
});

server.listen(port, '127.0.0.1', () => {
  console.log(TEXT.started(origin));
  if (!process.env.AEON_PORT && port !== USUAL_PORT) console.log(TEXT.moved(origin));
  if (wantsBrowser) openBrowser();
  const keepCopy = () => keepDailyCopy(base.ctx).catch((error) => console.error(error));
  setTimeout(keepCopy, SETTLED_IN).unref();
  setInterval(keepCopy, HOUR).unref();
  const settle = () => dailySpace(base.ctx).then(settleExplorations).catch((error) => console.error(error));
  settle();
  setInterval(settle, 60_000).unref();
});

// SIGHUP is what Windows sends when the window is closed.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => {
    server.close(() => base.close());
    server.closeAllConnections();
  });
}
