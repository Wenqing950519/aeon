import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const publicFile = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url));

function temporaryDirectory(context) {
  const directory = mkdtempSync(join(tmpdir(), 'aeon-package-'));
  context.after(() => rmSync(directory, { force: true, recursive: true, maxRetries: 5 }));
  return directory;
}

test('the browser asset URLs resolve from the public page', async () => {
  const { asset } = await import('../public/islands/assets.mjs');
  for (const page of ['https://example.test/', 'https://example.test/preview/islands.html']) {
    const base = new URL('.', page);
    for (const path of ['latest.json', 'art/world.bin', 'art/islands.webp']) {
      assert.equal(new URL(asset(path.split('/').at(-1)), page).href, new URL(`islands/${path}`, base).href);
    }
  }
  assert.throws(() => asset('constructor'));
});

test('the local server serves the geometry with its binary content type', { timeout: 10_000 }, async (context) => {
  const directory = temporaryDirectory(context);
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  const env = { ...process.env, AEON_PORT: String(port), AEON_DATA: directory, AEON_MODE: 'local' };
  const server = spawn(process.execPath, ['scripts/dev.mjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const exit = once(server, 'exit');
  try {
    await Promise.race([once(server.stdout, 'data'), exit.then(([code]) => Promise.reject(new Error(`Server exited with ${code}`)))]);
    const response = await fetch(`http://127.0.0.1:${port}/islands/art/world.bin`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(publicFile('islands/art/world.bin')));
  } finally {
    server.kill();
    await exit;
  }
});

const readArchive = `
import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    assert archive.testzip() is None
    assert b'@import' not in archive.read('islands/view.css')
    print(json.dumps(dict(entries=archive.namelist(), snapshot=json.loads(archive.read('islands/latest.json')))))
`;

const expectedSnapshot = {
  version: 1, edition: 1, demo: true, kind: 'procurement',
  events: ['start', 'catalog', 'quote', 'quote', 'commit', 'orders', 'finish', 'done'],
};

test('both packages include only the public page and the fixed demonstration', (context) => {
  const directory = temporaryDirectory(context);
  execFileSync(process.execPath, ['scripts/islands-build.mjs', '--output', directory]);
  const html = readFileSync(join(directory, 'AEON-Islands.html'), 'utf8');
  assert.match(html, /<style id="island-stage-css">/);
  assert.doesNotMatch(html, /@import\b/);
  assert.doesNotMatch(html, /<(?:link|script|img)\b[^>]+(?:href|src)="(?!data:)/);
  for (const [type, path] of [
    ['application/octet-stream', 'islands/art/world.bin'], ['image/webp', 'islands/art/islands.webp'],
    ['image/svg+xml', 'brand/AEON.svg'], ['image/svg+xml', 'brand/AEON-Symbol.svg'],
  ]) assert.ok(html.includes(`data:${type};base64,${publicFile(path).toString('base64')}`), type);
  const json = /data:application\/json;base64,([A-Za-z0-9+/=]+)/.exec(html);
  assert.ok(json);
  assert.deepEqual(JSON.parse(Buffer.from(json[1], 'base64')), expectedSnapshot);

  const packagePath = join(directory, 'AEON-Islands.zip');
  const { entries, snapshot } = JSON.parse(execFileSync('python', ['-c', readArchive, packagePath], { encoding: 'utf8' }));
  assert.deepEqual(entries.sort(), ['brand/AEON-Symbol.svg', 'brand/AEON.svg', 'index.html', 'islands/art/islands.webp', 'islands/art/world.bin',
    'islands/latest.json', 'islands/main.mjs', 'islands/stage.css', 'islands/view.css']);
  assert.deepEqual(snapshot, expectedSnapshot);
});
