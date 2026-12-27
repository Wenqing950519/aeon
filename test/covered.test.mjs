// The sign-in in front of a page that was open when its session ended: what stays out of reach behind it, and what does not wait.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { openApp } from './whole-app.mjs';

const { page, door, settled, all, open, wait, heading, press } = await openApp();
const isCovered = () => page.querySelector('dialog.cover') !== null;
const isHidden = () => page.body.classes.includes('is-hidden');

test('behind the sign-in nothing is left to see or to print, and only signing in takes it away', async () => {
  assert.match(await readFile(new URL('../public/css/sign-in.css', import.meta.url), 'utf8'), /^\.is-hidden > :not\(\.cover\) \{ visibility: hidden; \}$/m);
  assert.equal(isHidden(), false);
  door.isShut = true;
  await wait(4000);
  assert.deepEqual([isCovered(), isHidden()], [true, true]);
  const cover = page.querySelector('dialog.cover');
  cover.close(); // The back gesture of a phone does this. No key is pressed.
  await settled();
  assert.deepEqual([cover.isConnected, cover.open, isHidden()], [true, true, true]);
  await press('登入');
  assert.deepEqual([isCovered(), isHidden()], [false, false]);
});

test('an answer that comes while the sign-in is in front waits behind it, and so does another address', async () => {
  const { fetch } = globalThis;
  const late = Promise.withResolvers();
  globalThis.fetch = async (path, options) => {
    const given = await fetch(path, options);
    if (path === '/api/residents/names') await late.promise;
    return given;
  };
  await open('#/tasks?new=1');
  door.isShut = true;
  await wait(4000);
  late.resolve();
  await settled();
  assert.equal(all('dialog').length, 1, 'nothing opens on top of the sign-in');
  await open('#/worlds');
  assert.equal(page.title, '登入 - AEON｜紀元');
  await press('登入');
  assert.deepEqual([heading(), page.title], [['世界'], '世界 - AEON｜紀元']);
  globalThis.fetch = fetch;
});

test('a page the browser kept and brings back shows itself only once the session holds', async () => {
  const bringBack = async () => {
    globalThis.dispatchEvent(new Event('pagehide'));
    assert.equal(isHidden(), true);
    globalThis.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    assert.equal(isHidden(), true);
    await settled();
  };
  page.reloads = 0;
  await bringBack();
  assert.deepEqual([isHidden(), page.reloads], [false, 0]);
  door.isShut = true;
  await bringBack();
  assert.deepEqual([isHidden(), page.reloads], [true, 1]);
  door.isShut = false;
  await bringBack();
});

// The last one: a page that starts afresh asks for nothing any more.
test('when somebody signed out or changed the password elsewhere, nothing waits behind a sign-in', async () => {
  const { fetch } = globalThis;
  page.reloads = 0;
  door.isEnded = true;
  // The new password was set in this browser while a request was on its way, so its session is good again by now.
  globalThis.fetch = async (path, options) => {
    globalThis.fetch = fetch;
    await fetch(path, options);
    return Response.json({ error: { code: 'signed_out', message: '請重新登入。' } }, { status: 401 });
  };
  await wait(4000);
  assert.deepEqual([page.reloads, isCovered()], [0, false]);
  door.isShut = true;
  await wait(4000);
  assert.deepEqual([page.reloads, isCovered()], [1, false]);
  assert.deepEqual(await wait(10 * 60_000), []);
});
