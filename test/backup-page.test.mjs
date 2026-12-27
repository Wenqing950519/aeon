// 設定 → 備份: what a person reads before the data goes back to a copy, and what happens when that is not true any more.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { openCopies } from '../scripts/copies.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { openApp } from './whole-app.mjs';

const folder = mkdtempSync(path.join(tmpdir(), 'aeon-backup-page-'));
const base = openBase(null, openSqliteStore(path.join(folder, 'aeon.sqlite')));
base.ctx.copies = openCopies(path.join(folder, 'backups'), () => base.clock.now);
after(() => {
  base.store.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});
await addResidents(base.ctx, 1, { name: '甲' });
await base.must('POST', '/api/aeon/copies');
const { press, open, all, settled } = await openApp(base);
const names = async () => (await base.store.list('residents')).map(({ name }) => name);
const isClosed = async () => (await base.store.list('keys')).map(({ revoked_at: at }) => Boolean(at));
const question = () => all('dialog').at(-1).textContent;
async function agree() {
  all('dialog').at(-1).querySelector('footer').querySelectorAll('button').at(-1).click();
  await settled();
}

test('while somebody reads what going back costs, another resident and a connection are added: they are asked again', async () => {
  let startedOver = 0;
  globalThis.location.replace = () => { startedOver += 1; };
  await open('#/settings');
  await press('看存過的備份');
  await press('放回這一份');
  assert.match(question(), /那之後沒有新的活動紀錄。.*現在的 AI 連線照樣能用，不用重新建立。/s);

  const [id] = await addResidents(base.ctx, 1, { name: '乙' });
  await base.key({ type: 'resident', resident_id: id }, '乙專用');
  await agree();
  assert.match(question(), /還沒有放回.*重新算過.*那之後的 2 筆活動紀錄.*「乙專用」/s);
  assert.deepEqual([await names(), await isClosed(), startedOver], [['甲', '乙'], [false], 0], 'nothing is lost yet');

  await agree();
  assert.deepEqual([await names(), await isClosed(), startedOver], [['甲'], [true], 1], 'once they know, it happens');
});

test('an alert from before a file was put back leads to a connection that is gone, and says so', async () => {
  const [resident] = await addResidents(base.ctx, 1, { name: '丙' });
  const { task } = await base.must('POST', '/api/tasks', { title: '別人的事', brief: '寫一句話。' });
  const former = await base.key({ type: 'resident', resident_id: resident }, '從前的 AI');
  assert.equal((await base.agent(former, 'report', { task_id: task.id, report: { summary: '搶著做' } })).status, 403);
  await base.must('POST', '/api/aeon/import', { backup: await base.must('GET', '/api/aeon/export'), replace: true });
  await open('#/alerts');
  await press('看這條連線');
  assert.match(all('.toast').at(-1).textContent, /這是以前的連線，已經不在了/);
});

test('a real downloaded backup can be put back after the computer saves the data it will replace', async (t) => {
  let savedFile;
  t.mock.method(URL, 'createObjectURL', (file) => {
    savedFile = new File([file], '備份.json');
    return 'blob:backup';
  });
  const before = await names();
  await open('#/settings');
  await press('匯出全部資料');
  assert.match(question(), /已開始下載.*試過了，放得回來/s);
  assert.ok(savedFile?.size > 0);
  await press('關閉');
  assert.deepEqual(await names(), before);

  await addResidents(base.ctx, 1, { name: '剛新增的居民' });
  await press('匯入備份');
  const input = all('input[type="file"]').find((field) => field.getAttribute('aria-label') === '匯入備份');
  input.files = [savedFile];
  input.dispatchEvent(new Event('change'));
  await settled();
  assert.match(question(), /要用這份備份取代現在的資料嗎.*紀元會先把現在的資料存一份/s);
  assert.equal((await names()).length, before.length + 1);

  await agree();
  assert.deepEqual(await names(), before);
  const { copies } = await base.must('GET', '/api/aeon/copies');
  const first = copies.find(({ reason }) => reason === 'before-replace');
  assert.ok(first);
  const kept = await base.must('POST', '/api/aeon/copies/try', { name: first.name });
  assert.equal(kept.ok, true);
  assert.equal(kept.contents.residents, before.length + 1);
});
