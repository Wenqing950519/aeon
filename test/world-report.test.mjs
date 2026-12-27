import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asSpreadsheet } from '../public/js/spreadsheet.mjs';
import { addResidents, claimAll, openBase, runningWorld } from './helpers.mjs';

const partOf = (report, id) => report.parts.find((part) => part.id === id);

// Two residents, two rounds: the goods go to whoever is first in turn.
async function market(t) {
  const base = openBase(t);
  const { id, residents } = await runningWorld(base, 2, { template: 'harbor', name: '河口市集', config: { supply: 3 } });
  const [first, second] = await claimAll(base, residents, id);
  const send = async ({ key, taskId }, operation, more) => {
    const { status, body } = await base.agent(key, operation, { task_id: taskId, client: '某工具', model: '某模型', ...more });
    assert.equal(status, 200, JSON.stringify(body));
  };
  await send(first, 'act', { action: { kind: 'buy', quantity: 2 } });
  await send(second, 'act', { action: { kind: 'buy', quantity: 4 } });
  await send(first, 'lesson', { text: '先買先贏。' });
  const report = () => base.must('GET', `/api/worlds/${id}/report`);
  return { base, id, residents, report };
}

test('the result of a world can be read by somebody who was not there', async (t) => {
  const { base, id, report } = await market(t);
  await base.must('POST', `/api/worlds/${id}/finish`);
  const { title, subtitle, text, decisions, ...rest } = await report();
  assert.equal(title, '河口市集的結果');
  assert.match(subtitle, /^港口市集，2 位居民，\d+ 回合，\d{4}\/\d\d\/\d\d$/);
  assert.equal(decisions, 2);
  const [market_, best] = partOf(rest, 'facts').lines;
  assert.equal(market_, '1 回合裡一共供貨 3 單位，大家想買 6 單位，買到 3 單位。有 3 單位想買卻沒買到。');
  assert.equal(best, '買到最多的是居民1，2 單位。');
  assert.deepEqual(partOf(rest, 'people').table.rows, [['居民1', 2, 20, 980, 1, 0], ['居民2', 1, 10, 990, 1, 0]]);
  assert.deepEqual(partOf(rest, 'story').groups[0], { title: '第 1 回合', lines: ['居民1：想買 2 單位（買到 2 單位，付了 20 點）', '居民2：想買 4 單位（買到 1 單位，付了 10 點）', '大家想買 6 單位，供貨 3 單位，買到 3 單位。'] });
  assert.deepEqual(partOf(rest, 'lessons').lines, ['居民1：先買先贏。（等你審核）']);
  assert.match(partOf(rest, 'source').lines[0], /^誰做的決定：連線的 AI 2 次（某工具 · 某模型 2 次）。$/);
  assert.match(text, /居民2：買到 1 單位，花掉 10 點，剩下 990 點/);
  assert.doesNotMatch(text, /\bs\d\d\b|undefined|null|NaN|\[object/);
});

test('a world that still runs says so, and one where nothing happened yet has nothing to tell', async (t) => {
  const { base, report } = await market(t);
  assert.match((await report()).subtitle, /進行中，這是到目前為止的結果$/);
  const residents = await addResidents(base.ctx, 1);
  const { world: { id: draft } } = await base.must('POST', '/api/worlds', { name: '還沒開始的世界', template: 'harbor', residents });
  const empty = await base.must('GET', `/api/worlds/${draft}/report`);
  assert.equal(empty.decisions, 0);
  assert.match(empty.subtitle, /還沒開始/);
  assert.equal((await base.admin('GET', '/api/worlds/wld_nobody/report')).status, 404);
});

test('rounds played by the script or skipped by the admin are never passed off as decisions of an AI', async (t) => {
  const { base, id, report } = await market(t);
  await base.must('POST', `/api/worlds/${id}/demo-round`);
  await base.must('POST', `/api/worlds/${id}/settle`, { force: true });
  const source = partOf(await report(), 'source').lines.join('\n');
  assert.match(source, /示範代打 2 次/);
  assert.match(source, /管理員略過 \d 次/);
  assert.match(source, /不能用來判斷 AI 會怎麼做/);
});

test('somebody who passes the result on is told that private words are in it, and only then', async (t) => {
  const { base, id, report, residents } = await market(t);
  const told = async () => partOf(await report(), 'source').lines.some((line) => line.includes('私訊'));
  assert.equal(await told(), false);
  const [first, second] = await claimAll(base, residents, id);
  const { body: packet } = await base.agent(first.key, 'next', { task_id: first.taskId });
  const [, other] = packet.view.people;
  await base.agent(first.key, 'act', { task_id: first.taskId, action: { kind: 'message', to: other.seat, topic: 'help' } });
  await base.agent(second.key, 'act', { task_id: second.taskId, action: { kind: 'pass' } });
  assert.equal(await told(), true);
  assert.match(partOf(await report(), 'story').groups[1].lines[0], /^居民1：傳訊息給居民2：/);
});

test('every template tells its own result, with names instead of codes', async (t) => {
  const base = openBase(t);
  const shop = await runningWorld(base, 2, { template: 'procurement' });
  const key = await base.key({ type: 'world', world_id: shop.id });
  const { body: { task } } = await base.agent(key, 'next');
  await base.agent(key, 'act', { task_id: task.id, action: { kind: 'commit', quote_id: 'q-9', confirm: true, idempotency_key: 'one' } });
  await base.agent(key, 'act', { task_id: task.id, action: { kind: 'finish', note: '太貴了，不買。' } });
  const bought = await base.must('GET', `/api/worlds/${shop.id}/report`);
  assert.match(partOf(bought, 'facts').lines[0], /^2 位居民裡，1 位決定不買，1 位還沒做完。$/);
  assert.deepEqual(partOf(bought, 'story').groups[0].lines, ['確認下單（沒有成功：商店找不到這一項）', '結束採購：太貴了，不買。']);

  const room = await runningWorld(base, 2, { template: 'freeform', config: { setting: '一間房間', roles: {} } });
  await base.must('POST', `/api/worlds/${room.id}/demo-round`);
  const { text } = await base.must('GET', `/api/worlds/${room.id}/report`);
  assert.match(text, /完成 1 回合/);
  assert.doesNotMatch(text, /\bs\d\d\b/);
});

test('a large world is told by numbers, and what goes to an AI always fits into an assignment', async (t) => {
  const base = openBase(t);
  const { id } = await runningWorld(base, 40, { template: 'harbor' });
  for (let round = 0; round < 3; round += 1) await base.must('POST', `/api/worlds/${id}/demo-round`);
  const report = await base.must('GET', `/api/worlds/${id}/report`);
  assert.match(partOf(report, 'story').groups[0].lines[0], /^(\S+ \d+ 位、?)+$/);
  assert.ok(report.brief.length <= 8000, String(report.brief.length));
  const { task } = await base.must('POST', '/api/tasks', { title: '寫成一頁報告', brief: report.brief });
  assert.equal(task.brief, report.brief);
  const { rows } = await base.must('GET', `/api/worlds/${id}/decisions`);
  assert.equal(rows.length, report.decisions);
});

test('a spreadsheet gets readable Chinese and never a formula an AI wrote', () => {
  const file = asSpreadsheet({ columns: ['居民', '做了什麼'], rows: [['阿福', '=HYPERLINK("http://example.com","看這裡")'], ['小林', '說：「好」，然後\n離開'], ['-3', -3]] });
  assert.ok(file.startsWith('\uFEFF"居民","做了什麼"\r\n'));
  assert.ok(file.includes('"\'=HYPERLINK(""http://example.com"",""看這裡"")"'));
  assert.ok(file.includes('"說：「好」，然後\n離開"'));
  assert.ok(file.endsWith('"\'-3","-3"\r\n'));
});
