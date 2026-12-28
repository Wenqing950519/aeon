// The backup page uses the same trial for a download and a selected file; the server is the only one that replaces data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from './whole-app.mjs';

const { open, press, all, settled, wait } = await openApp();
const fetchPage = globalThis.fetch;
const AT = '2026-12-27T08:00:00.000Z';
const backupOf = (version, separator = '') => new File([`{"format":"aeon-backup-${version}","exported_at":"${AT}","tables":{${separator}},"fingerprint":"${'0'.repeat(64)}"}`], '備份.json');
const ID = 'back_trial';
const PATH = '/api/aeon/restore';
const AT_RESTORE = PATH + '/' + ID;
const COPIES = '/api/aeon/copies';
const SOURCE = '/api/aeon/export';
const READY = {
  id: ID, stage: 'ready', exported_at: AT, last_at: AT, contents: { residents: 4, worlds: 1, events: 12 },
  present_counts: { residents: 5, worlds: 2 }, newer: 3, closes: [], replaces: true, seen: 'before',
};
const reply = (answer, status = 200) => Response.json(answer, { status });
const done = () => reply({ id: ID, stage: 'done' });
const front = () => all('dialog').at(-1);
const question = () => front()?.textContent ?? '';

test.afterEach(async () => {
  for (const dialog of all('dialog')) dialog.close();
  await settled();
});

function serve(t, routes) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    const { method = 'GET', body } = options;
    if (address === COPIES && method === 'GET') {
      return reply({ automatic: false, copies: [], largest_file: 50_000_000, largest_whole: 10_000_000 });
    }
    const route = routes[address];
    if (!route) return fetchPage(address, options);
    requests.push({ address, body });
    return route(body);
  });
  return requests;
}

async function pick(label, file) {
  await press(label);
  const input = all('input[type="file"]').find((node) => node.getAttribute('aria-label') === label);
  input.files = [file];
  input.dispatchEvent(new Event('change'));
  await settled();
}

test('the downloaded file and a legacy selected file can both be tried without replacing anything', async (t) => {
  const exported = backupOf(4);
  const requests = serve(t, {
    [SOURCE]: () => new Response(exported),
    [PATH + '/whole']: () => reply(READY),
    [AT_RESTORE + '/stop']: done,
  });
  const download = t.mock.method(URL, 'createObjectURL', () => 'blob:backup');
  await open('#/settings');
  await press('匯出全部資料');
  assert.match(question(), /已開始下載.*創世紀-備份-.*試過了，放得回來/s);
  assert.match(question(), /4 位居民、1 個世界、12 筆活動紀錄/);
  assert.equal(download.mock.callCount(), 1);
  assert.equal(await download.mock.calls[0].arguments[0].text(), await exported.text());
  await press('關閉');
  await pick('檢查檔案', exported);
  assert.match(question(), /備份\.json.*試過了，放得回來/s);
  assert.deepEqual(requests.map(({ address }) => address), [SOURCE, PATH + '/whole', AT_RESTORE + '/stop', PATH + '/whole', AT_RESTORE + '/stop']);
  await press('關閉');
});

test('cancelling a large file shows progress, stops the trial and ignores an answer that arrives late', async (t) => {
  const file = backupOf(5, '\n');
  const part = Promise.withResolvers();
  const requests = serve(t, {
    [PATH]: () => reply({ id: ID, stage: 'read', from: 0, take: file.size, size: file.size }),
    [AT_RESTORE + '/part?from=0']: () => part.promise,
    [AT_RESTORE + '/stop']: done,
  });
  await open('#/settings');
  await pick('匯入備份', file);
  assert.match(question(), /正在讀取備份/);
  assert.equal(front().querySelector('progress').getAttribute('max'), String(file.size));
  assert.deepEqual(JSON.parse(requests[0].body), { size: file.size });
  assert.equal(await requests[1].body.text(), await file.text());
  await press('取消');
  assert.equal(requests.at(-1).address, AT_RESTORE + '/stop');
  part.resolve(reply(READY));
  await settled();
  assert.equal(front(), undefined);
  assert.equal(requests.at(-1).address, AT_RESTORE + '/stop');
  assert.equal(requests.length, 3);
});

test('changing present data after a recovery download asks for a fresh preview and a fresh copy before it can replace', async (t) => {
  const file = backupOf(4);
  let finishes = 0;
  const requests = serve(t, {
    [PATH + '/whole']: () => reply(READY),
    [SOURCE]: () => new Response(file),
    [AT_RESTORE + '/finish']: () => (++finishes === 1 ? reply({ error: { code: 'data_moved_on', message: '資料已變更。' } }, 409) : done()),
    [AT_RESTORE + '/next']: () => reply({ ...READY, present_counts: { residents: 6, worlds: 2 }, newer: 4, seen: 'after' }),
    [AT_RESTORE + '/stop']: done,
  });
  const download = t.mock.method(URL, 'createObjectURL', () => 'blob:backup');
  const reload = t.mock.fn();
  globalThis.location.replace = reload;
  t.after(() => { delete globalThis.location.replace; });
  await open('#/settings');
  await pick('匯入備份', file);
  assert.match(question(), /現在的 5 位居民、2 個世界/);
  await press('下載目前的備份');
  assert.match(question(), /已開始下載.*匯入前的備份/s);
  assert.equal(finishes, 0);
  assert.equal(download.mock.callCount(), 1);

  await press('已留存備份，取代現在的資料');
  assert.match(question(), /還沒有放回.*重新算過.*現在的 6 位居民、2 個世界/s);
  assert.equal(finishes, 1);
  assert.equal(reload.mock.callCount(), 0);

  await press('下載目前的備份');
  assert.equal(download.mock.callCount(), 2);
  await press('已留存備份，取代現在的資料');
  assert.deepEqual(requests.filter(({ address }) => address.endsWith('/finish')).map(({ body }) => JSON.parse(body)), [
    { replace: true, seen: 'before' },
    { replace: true, seen: 'after' },
  ]);
  assert.equal(reload.mock.callCount(), 1);
});

test('an incomplete backup download leaves the current data and the restore unchanged', async (t) => {
  const requests = serve(t, {
    [PATH + '/whole']: () => reply(READY),
    [SOURCE]: () => new Response('{"format":"aeon-backup-5"'),
    [AT_RESTORE + '/stop']: done,
  });
  const download = t.mock.method(URL, 'createObjectURL', () => 'blob:backup');
  await open('#/settings');
  await pick('匯入備份', backupOf(4));
  await press('下載目前的備份');
  assert.match(all('.toast').at(-1).textContent, /這次沒有存成/);
  assert.equal(download.mock.callCount(), 0);
  assert.deepEqual(requests.map(({ address }) => address), [PATH + '/whole', SOURCE, SOURCE, SOURCE, AT_RESTORE + '/stop']);
});

test('retrying a part asks where the server left off before sending more of the file', async (t) => {
  const file = backupOf(5, '\n');
  const halfway = Math.floor(file.size / 2);
  const requests = serve(t, {
    [PATH]: () => reply({ id: ID, stage: 'read', from: 0, take: halfway, size: file.size }),
    [AT_RESTORE + '/part?from=0']: () => reply({ error: { code: 'busy', message: '請稍後再試。' } }, 503),
    [AT_RESTORE + '/next']: () => reply({ id: ID, stage: 'read', from: halfway, take: file.size - halfway, size: file.size }),
    [AT_RESTORE + '/part?from=' + halfway]: () => reply(READY),
    [AT_RESTORE + '/stop']: done,
  });
  await open('#/settings');
  await pick('檢查檔案', file);
  assert.match(question(), /正在讀取備份/);
  await wait(1000);
  assert.match(question(), /試過了，放得回來/);
  assert.deepEqual(requests.map(({ address }) => address), [
    PATH, AT_RESTORE + '/part?from=0', AT_RESTORE + '/next', AT_RESTORE + '/part?from=' + halfway, AT_RESTORE + '/stop',
  ]);
  assert.equal(await requests[3].body.text(), await file.slice(halfway).text());
});

test('when there are only alerts and activity, the preview still shows what the restore will replace', async (t) => {
  const requests = serve(t, {
    [PATH + '/whole']: () => reply({ ...READY, present_counts: { residents: 0, worlds: 0, events: 4, alerts: 2 } }),
    [AT_RESTORE + '/stop']: done,
  });
  await open('#/settings');
  await pick('匯入備份', backupOf(4));
  assert.match(question(), /要用這份備份取代現在的資料嗎.*4 筆活動紀錄、2 則警示/s);
  assert.doesNotMatch(question(), /0 位居民、0 個世界/);
  await press('取消');
  assert.deepEqual(requests.map(({ address }) => address), [PATH + '/whole', AT_RESTORE + '/stop']);
});
