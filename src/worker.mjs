// AEON on Cloudflare: the public-mode handler around a D1 database. Files in public/ are answered by
// the platform before this code runs, see `assets` in wrangler.jsonc; what they need in headers is
// in public/_headers. The kit and the two documents are bundled as text, so nothing reads a disk.
import GLOSSARY from '../docs/glossary.md';
import GUIDE from '../docs/guide.md';
import KIT_AGENTS from '../kit/AGENTS.md';
import KIT_README from '../kit/README.md';
import KIT_AEON from '../kit/aeon.py';
import KIT_RUNNER from '../kit/runner.py';
import { createAeon } from './core/aeon.mjs';
import { settleExplorations } from './core/exploration.mjs';
import { retrievalClient } from './core/web-search.mjs';
import { dailySpace } from './core/spaces.mjs';
import { createHandler } from './http/handler.mjs';
import { plain, withPublicHeaders } from './http/respond.mjs';
import { openD1Store } from './store/d1.mjs';

const KIT = { 'aeon.py': KIT_AEON, 'runner.py': KIT_RUNNER, 'AGENTS.md': KIT_AGENTS, 'README.md': KIT_README };

const buildHandler = (env) => createHandler({
  ctx: { ...createAeon({ store: openD1Store(env.DB) }), fetcher: retrievalClient(env.AEON_SEARCH_KEY) },
  // Written here and not read from a setting: were it ever missing, the handler would think it is local and trust everyone.
  mode: 'public',
  publicHost: env.AEON_HOST,
  secrets: { sessionKey: env.AEON_SESSION_KEY, setupCode: env.AEON_SETUP_CODE },
  clientAddress: (request) => request.headers.get('cf-connecting-ip'),
  limiter: { check: async (caller) => (await env.STRANGERS.limit({ key: caller })).success },
  readGlossary: () => GLOSSARY,
  readGuide: () => GUIDE,
  readKit: (name) => KIT[name],
});

// The handler holds settings and bindings only, nothing about a request, so an isolate keeps one.
let handle;

export default {
  async scheduled(_controller, env) {
    const root = createAeon({ store: openD1Store(env.DB) });
    await settleExplorations(await dailySpace(root));
  },
  async fetch(request, env) {
    try {
      handle ??= buildHandler(env);
    } catch (error) {
      // A name or a secret is missing. Nothing is served until it is there; the log says which one.
      console.error(error);
      return withPublicHeaders(plain(500, '紀元還沒有設定完成。'), new URL(request.url).pathname);
    }
    // Reaching this code with a file name means that public/ has no such file.
    return await handle(request) ?? withPublicHeaders(plain(404, '找不到這個頁面。'), new URL(request.url).pathname);
  },
};
