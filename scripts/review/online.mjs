// An AEON of the online version on this computer: put together like in src/worker.mjs around a D1 database, with an admin who
// has signed in. The password and the secrets are made up for each one and kept nowhere.
import { randomBytes } from 'node:crypto';
import { migrationStatements } from '../../test/engine.mjs';
import { loadFrom, speak } from './server.mjs';

const HOST = 'aeon.example.com';
const ORIGIN = `https://${HOST}`;
const madeUp = () => randomBytes(24).toString('hex');

// program: the folder of the AEON, by default this one.
export async function openOnlineAeon(db, program = '.') {
  const modules = ['src/core/aeon.mjs', 'src/http/handler.mjs', 'src/store/d1.mjs'].map((file) => loadFrom(program, file));
  const [{ createAeon }, { createHandler }, { openD1Store }] = await Promise.all(modules);
  await db.batch(migrationStatements().map((statement) => db.prepare(statement)));
  const secrets = { sessionKey: madeUp(), setupCode: madeUp() };
  const handle = createHandler({
    ctx: createAeon({ store: openD1Store(db) }), mode: 'public', publicHost: HOST, secrets,
    clientAddress: () => '203.0.113.7', readGlossary: async () => '', readGuide: async () => '',
  });
  let cookie = null;

  async function send({ method, path, headers, body }) {
    const answer = await handle(new Request(ORIGIN + path, {
      method, headers: { 'content-type': 'application/json', ...(cookie && path.startsWith('/api/') ? { cookie } : {}), ...headers },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    }));
    cookie ??= answer.headers.get('set-cookie')?.split(';')[0] ?? null;
    return { status: answer.status, headers: Object.fromEntries(answer.headers), bytes: Buffer.from(await answer.arrayBuffer()) };
  }

  const spoken = speak(ORIGIN, send);
  await spoken.api('POST', '/admin/setup', { code: secrets.setupCode, password: madeUp() });
  return { ...spoken, read: (path, tag) => send({ method: 'GET', path: `/api${path}`, headers: tag ? { 'if-none-match': tag } : {} }) };
}
