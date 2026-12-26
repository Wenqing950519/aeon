// An AEON on a public address, with a browser that keeps its cookie. Same fixtures as helpers.mjs.
import { createHandler } from '../src/http/handler.mjs';
import { openBase } from './helpers.mjs';

export const HOST = 'aeon.example.com';
export const PUBLIC_ORIGIN = `https://${HOST}`;
export const SECRETS = { sessionKey: 'example-session-key-example-session-key', setupCode: 'example-setup-code-example-setup-code' };
export const PASSWORD = 'a long example password';

export const publicOptions = (ctx) => ({
  ctx, mode: 'public', publicHost: HOST, secrets: SECRETS,
  clientAddress: (request) => request.headers.get('x-test-address') ?? '203.0.113.7',
  readGlossary: async () => '# 名詞表', readGuide: async () => '# 使用說明', readKit: async (name) => `kit ${name}`,
});

export function openPublicBase(context, overrides = {}) {
  const local = openBase(context);
  const { ctx, store, clock } = local;
  const handle = createHandler({ ...publicOptions(ctx), ...overrides });
  const browser = { cookie: '' };

  // `body: undefined` sends no body. Headers given here win over the browser's own.
  async function send(method, path, { body, headers = {} } = {}) {
    const response = await handle(new Request(PUBLIC_ORIGIN + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
    const text = await response.text();
    return { status: response.status, headers: response.headers, text, body: text.startsWith('{') ? JSON.parse(text) : null };
  }

  async function admin(method, path, body, headers = {}) {
    const answer = await send(method, path, {
      body, headers: { ...(browser.cookie ? { cookie: browser.cookie } : {}), ...(method === 'GET' ? {} : { origin: PUBLIC_ORIGIN, 'x-aeon': '1' }), ...headers },
    });
    const cookie = answer.headers.get('set-cookie');
    if (cookie) [browser.cookie] = cookie.split(';');
    return answer;
  }

  return {
    ctx, store, clock, handle, browser, send, admin, localKey: () => local.key(),
    setUp: (extra = {}) => admin('POST', '/api/admin/setup', { code: SECRETS.setupCode, password: PASSWORD, ...extra }),
    signIn: (password = PASSWORD, address = '203.0.113.7') => admin('POST', '/api/admin/login', { password }, { 'x-test-address': address }),
  };
}
