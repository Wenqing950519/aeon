// The files an AI session or a person downloads to connect. They are public and hold no secrets.
// `readKit` is (file name) -> text, supplied by the deployment.
import { json } from '../http/respond.mjs';

const TYPES = { 'aeon.py': 'text/plain', 'runner.py': 'text/plain', 'AGENTS.md': 'text/markdown', 'README.md': 'text/markdown' };

const refuse = (status, message, fix, headers) => json({ error: { code: status === 405 ? 'method_not_allowed' : 'not_found', message, fix }, next_steps: fix }, status, headers);

export async function handleKit(readKit, request, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405, 'These files are read only.', 'Use GET.', { allow: 'GET, HEAD' });
  const name = url.pathname.slice('/kit/'.length);
  if (!readKit || !Object.hasOwn(TYPES, name)) return refuse(404, 'No such file.', `The kit has ${Object.keys(TYPES).join(', ')}.`);
  return new Response(await readKit(name), { headers: { 'content-type': `${TYPES[name]}; charset=utf-8`, 'cache-control': 'no-store' } });
}
