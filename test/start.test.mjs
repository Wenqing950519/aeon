import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { findAddress } from '../scripts/address.mjs';

// A program that answers everything with one text. Resolves to its port.
const program = (t, text) => new Promise((resolve) => {
  const server = createServer((_, outgoing) => outgoing.end(text));
  t.after(() => server.close());
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});

test('the usual port is used when it is free, and the next free one when another program has it', async (t) => {
  const taken = await program(t, 'something else');
  const found = await findAddress({ usual: taken });
  assert.equal(found.state, 'free');
  assert.ok(found.port > taken && found.port < taken + 10);
  assert.deepEqual(await findAddress({ usual: found.port }), { port: found.port, state: 'free' });
});

test('an AEON that is already open is found instead of starting another one', async (t) => {
  const port = await program(t, JSON.stringify({ mode: 'local', setup_needed: false, signed_in: true }));
  assert.deepEqual(await findAddress({ usual: port }), { port, state: 'running' });
  assert.deepEqual(await findAddress({ chosen: port, usual: 8800 }), { port, state: 'running' });
});

test('a port that somebody asked for is never replaced by another', async (t) => {
  const port = await program(t, '<html></html>');
  assert.deepEqual(await findAddress({ chosen: port, usual: 8800 }), { port, state: 'taken' });
});
