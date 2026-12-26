// Local server: node:http around the fetch-style handler, plus the static files in public/.
//   node scripts/dev.mjs [--open]      AEON_PORT (default 8800), AEON_DATA (default .local)
// AEON_MODE=public tries out the sign-in of a public address on this computer. It needs
// AEON_SESSION_KEY and AEON_SETUP_CODE, two different texts of at least 32 characters.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandler } from '../src/http/handler.mjs';
import { PAGE_SECURITY, plain, withPublicHeaders } from '../src/http/respond.mjs';
import { openLocalAeon } from './local.mjs';

const port = Number(process.env.AEON_PORT || 8800);
const origin = `http://127.0.0.1:${port}`;
const root = fileURLToPath(new URL('..', import.meta.url));
const publicDirectory = path.join(root, 'public');
const LOOPBACK = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
const TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
const SECURITY = { 'cache-control': 'no-store', ...PAGE_SECURITY };
const mode = process.env.AEON_MODE || 'local';

const base = openLocalAeon();
const handle = createHandler({
  ctx: base.ctx,
  // The server listens on 127.0.0.1 only and the Host is checked below, so every caller is local.
  isAdmin: () => true,
  mode,
  publicHost: `127.0.0.1:${port}`,
  secrets: { sessionKey: process.env.AEON_SESSION_KEY, setupCode: process.env.AEON_SETUP_CODE },
  clientAddress: () => '127.0.0.1',
  readGlossary: () => readFile(path.join(root, 'docs', 'glossary.md'), 'utf8'),
  readGuide: () => readFile(path.join(root, 'docs', 'guide.md'), 'utf8'),
  readKit: (name) => readFile(path.join(root, 'kit', name), 'utf8'),
});

async function serveFile(pathname) {
  const file = path.normalize(path.join(publicDirectory, decodeURIComponent(pathname === '/' ? '/index.html' : pathname)));
  const type = TYPES[path.extname(file)];
  if (!file.startsWith(publicDirectory + path.sep) || !type) return plain(404, '找不到這個頁面。');
  try {
    return new Response(await readFile(file), { headers: { 'content-type': `${type}; charset=utf-8` } });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return plain(404, '找不到這個頁面。');
    throw error;
  }
}

const LARGEST_BODY = 64 * 1024 * 1024;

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

async function answer(incoming) {
  const { size, body } = await readAll(incoming);
  if (!LOOPBACK.has(incoming.headers.host)) return plain(403, 'Local access only.');
  const { method } = incoming;
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const request = new Request(new URL(incoming.url, `http://${incoming.headers.host}`), {
    method, headers: { ...incoming.headers, ...(hasBody ? { 'content-length': String(size) } : {}) }, ...(hasBody ? { body } : {}),
  });
  const { pathname } = new URL(request.url);
  const response = await handle(request) ?? (hasBody ? plain(405, 'Method not allowed.') : await serveFile(pathname));
  return mode === 'public' ? withPublicHeaders(response, pathname) : response;
}

function openBrowser() {
  spawn('cmd', ['/c', 'start', '', `${origin}/`], { stdio: 'ignore', detached: true }).unref();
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
  outgoing.end(Buffer.from(await response.arrayBuffer()));
});

const wantsBrowser = process.argv.includes('--open');

server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`${origin} 已經有程式在使用。如果是 AEON｜紀元，直接用瀏覽器打開就好；否則請設定 AEON_PORT 換一個埠號。`);
  base.close();
  process.exitCode = 1;
});

server.listen(port, '127.0.0.1', () => {
  console.log(`AEON｜紀元已啟動：${origin}/（按 Ctrl+C 停止）`);
  if (wantsBrowser) openBrowser();
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close(() => base.close());
    server.closeAllConnections();
  });
}
