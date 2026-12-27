// Pages ask for the same thing every few seconds, and most of the time nothing has happened. Every answer therefore
// carries a tag with two halves: what the data was when it was read, and what the answer says. While the first half
// holds, the answer is not even worked out again. When only the second one does, it is not sent again.
import { sha256 } from '../core/canonical.mjs';
import { jsonText } from './respond.mjs';

// Some answers depend on the clock too, such as a key that has expired, so the first half lasts this long at most.
const LASTS = 30_000;

const short = async (text) => (await sha256(text)).slice(0, 16);

// A network in between may mark a tag as weak.
const readTag = (request) => /^(?:W\/)?"(\w+)-(\w+)"$/.exec(request.headers.get('if-none-match') ?? '')?.slice(1) ?? [];

// work() resolves to the plain data of the answer.
export async function answerUnlessKnown(ctx, request, work) {
  const [knownData, knownAnswer] = readTag(request);
  // Read before the data: a change that lands in between then shows up at the next request.
  const change = await ctx.store.get('changes', { id: 'aeon' });
  const data = await short([ctx.space?.id, change?.stamp, Math.floor(ctx.now() / LASTS), request.url].join('\n'));
  const tag = (answer) => ({ etag: `"${data}-${answer}"` });
  const unchanged = (answer) => new Response(null, { status: 304, headers: { 'cache-control': 'no-store', ...tag(answer) } });
  if (data === knownData) return unchanged(knownAnswer);
  const text = JSON.stringify(await work());
  const answer = await short((ctx.space?.id ?? '') + text);
  return answer === knownAnswer ? unchanged(answer) : jsonText(text, 200, tag(answer));
}
