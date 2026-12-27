import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORIGIN, openBase } from './helpers.mjs';

const agent = '/agent/v1/report';
const mcp = '/mcp';
const limit = 1024 * 1024;
const encode = (text) => new TextEncoder().encode(text);

async function send(base, path, text, chunk = 1024) {
  const bytes = encode(text);
  let sent = 0;
  let stopped = false;
  const body = new ReadableStream({
    pull(controller) {
      if (sent >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(sent, sent + chunk));
      sent += chunk;
    },
    cancel() { stopped = true; },
  });
  const headers = { authorization: `Bearer ${await base.key()}`, 'mcp-protocol-version': '2025-11-25' };
  const request = new Request(ORIGIN + path, { method: 'POST', body, headers, duplex: 'half' });
  const response = await base.handle(request);
  return { status: response.status, data: await response.json(), sent, stopped };
}

test('a stream stops at the byte limit, whatever it claims to be', async (t) => {
  const base = openBase(t);
  for (const [path, prefix] of [
    [mcp, '{"method":"tools/call","params":{"name":"next_task","arguments":{"report":{"private":{'],
    [mcp, '{"message":"submit_report","private":{'],
    [agent, '{"report":{"private":{"s01":"'],
    [agent, '{"report":{"summary":"'],
    [agent, ''],
  ]) {
    const response = await send(base, path, prefix + ' '.repeat(2 * limit));
    assert.equal(response.status, 413, prefix);
    assert.ok(response.stopped && response.sent <= limit + 3072, `${path} read ${response.sent} bytes`);
  }
});

test('the longest answers there are fit, whichever way they come in', async (t) => {
  const base = openBase(t);
  const entries = Array.from({ length: 144 }, (_, i) => [`s${String(i + 1).padStart(2, '0')}`, '海'.repeat(600)]);
  const ruling = { public: '岸'.repeat(2000), private: Object.fromEntries(entries) };
  const essay = { summary: '結論', content: '好'.repeat(100_000) };
  // Some clients write every character as \uXXXX, which doubles its size.
  const escaped = (value) => JSON.stringify(value).replace(/[^\0-\x7f]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16)}`);
  for (const report of [ruling, essay]) {
    for (const write of [JSON.stringify, escaped]) {
      const args = { report, task_id: 'absent' };
      assert.equal((await send(base, agent, write(args), 997)).status, 404);
      const reply = await send(base, mcp, write({ jsonrpc: '2.0', id: 1, params: { arguments: args, name: 'submit_report' }, method: 'tools/call' }), 997);
      assert.deepEqual([reply.status, reply.data.result.structuredContent.error.code], [200, 'not_found']);
    }
  }
});
