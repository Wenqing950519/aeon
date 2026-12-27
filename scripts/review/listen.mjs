// Loaded into an AEON before it starts: writes down every call that an AI makes and what it was told, without keys and
// codes. AEON itself runs unchanged. AEON_HEARD names the file.
import { subscribe } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';
import { hideSecrets } from './secrets.mjs';

const FROM_AN_AI = /^\/(?:agent\/v1|mcp|kit)\b/;

// Copies what passes through one method of a stream.
function copyFrom(stream, method) {
  const parts = [];
  const own = stream[method];
  stream[method] = function copied(chunk, ...rest) {
    if (chunk && typeof chunk !== 'function') parts.push(Buffer.from(chunk));
    return own.call(this, chunk, ...rest);
  };
  return () => hideSecrets(Buffer.concat(parts).toString());
}

subscribe('http.server.request.start', ({ request, response }) => {
  if (!FROM_AN_AI.test(request.url)) return;
  const started = Date.now();
  const [asked, told, toldLast] = [copyFrom(request, 'push'), copyFrom(response, 'write'), copyFrom(response, 'end')];
  response.once('finish', () => appendFileSync(process.env.AEON_HEARD, `${JSON.stringify({
    at: new Date(started).toISOString(), ms: Date.now() - started, method: request.method, path: request.url,
    status: response.statusCode, client: request.headers['user-agent'], asked: asked(), told: told() + toldLast(),
  })}\n`));
});
