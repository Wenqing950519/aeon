import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explorationBrief } from '../public/js/exploration-brief.mjs';
import { addResidents, openBase, ORIGIN } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

const path = '/api/explorations';

test('the prompt, connection, live clock and private report all belong to one daily visit after the split', async (t) => {
  const base = openBase(t);
  const row = { archived: false, created_at: '2026-12-28T00:00:00.000Z' };
  await base.store.createSpace({ ...row, id: 'daily', name: '日常' }, { ...row, id: 'legacy', name: '研究' });
  const call = async (space, suffix = '', body) => {
    const headers = { origin: ORIGIN, 'x-aeon': '1', 'x-aeon-space': space };
    const response = await base.handle(new Request(ORIGIN + path + suffix, {
      headers, method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    }));
    return response.json();
  };
  const resident_ids = await addResidents({ ...base.ctx, store: base.store.inSpace('daily') }, 24);
  const options = { minutes: 240, resident_ids, step_limit: 48, grant: 2 };
  assert.equal((await call('legacy', '', options)).error.code, 'daily_only');
  const { session, code, error } = await call('daily', '', options);
  assert.equal(error, undefined);
  const at = '/' + session.id;
  const prompt = explorationBrief(session, code, ORIGIN);
  for (const example of ['24 位', '4 小時', '10 分鐘', '48 步', code, 'life_next', session.id]) {
    assert.ok(prompt.includes(example));
  }
  assert.equal((await call('legacy', at)).error.code, 'daily_only');
  const access = await successful(base.agent('', 'connect', { code }));
  assert.equal(access.exploration.status, 'waiting');
  const first = await successful(connection(base, access.key, 'arrive').next());
  assert.equal(first.exploration.status, 'active');
  const { ends_at } = first.exploration;
  base.clock.now += 7200000;
  const { session: live, code: fresh } = await call('daily', at + '/renew', {});
  assert.equal(live.remaining_seconds, 7200);
  assert.ok(explorationBrief(live, fresh, ORIGIN).includes(ends_at));
  const second = await successful(base.agent('', 'connect', { code: fresh }));
  assert.equal(second.exploration.ends_at, ends_at);
  assert.equal((await successful(base.agent(second.key, 'status'))).exploration.remaining_seconds, 7200);
  assert.equal((await call('daily', at + '/wrap', {})).session.status, 'wrapping');
  assert.equal((await call('daily', at + '/stop', {})).session.status, 'ended');
  const result = await call('daily', at);
  assert.equal(result.report.people.length, 24);
  assert.equal(result.report.model_usage, null);
  assert.equal((await call('daily')).sessions.length, 1);
  assert.ok(!JSON.stringify(result).includes(second.key));
});

test('the prompt gives every resident a separate AI, and says how to take turns', async (t) => {
  const base = openBase(t);
  const ids = await addResidents(base.ctx, 4);
  const briefOf = async (resident_ids, options = {}) => {
    const { session, code } = await base.must('POST', path, { resident_ids, minutes: 30, time_first: true, ...options });
    await base.must('POST', path + '/' + session.id + '/stop');
    return explorationBrief(session, code, ORIGIN);
  };
  const together = await briefOf(ids, { parallelism: 4, social: true });
  for (const rule of ['每位居民由一個全新的子代理擔任', '請勿在同一段對話裡輪流當好幾位居民', '4 位可以同時進行', '只透過紀元的邀請', '這段對話只當一位居民', '"resident_id":"〔居民代號〕"', ids.join('、')]) {
    assert.ok(together.includes(rule), rule);
  }
  const inTurn = await briefOf(ids, { parallelism: 2 });
  assert.ok(inTurn.includes('同時最多 2 位，請輪流進行'));
  assert.ok(inTurn.includes('本場沒有開放居民合作'));
  const alone = await briefOf(ids.slice(0, 1));
  assert.ok(!alone.includes('子代理'));
  assert.ok(alone.includes('你就是紀元裡的一位居民'));
});

test('time-first visits fund unconfigured residents and keep ordinary balances intact', async (t) => {
  const base = openBase(t);
  const resident_ids = await addResidents(base.ctx, 2);
  const options = { resident_ids, minutes: 120, time_first: true };
  const { session, code } = await base.must('POST', path, options);
  assert.equal(session.step_limit, 1000);
  assert.equal(session.funded, 1000);
  assert.equal(session.web_limit, 0);
  assert.equal(session.started_at, null);
  const { key } = await successful(base.agent('', 'connect', { code }));
  const agent = connection(base, key, 'first');
  const first = await successful(agent.next());
  assert.equal(first.exploration.remaining_seconds, 7200);
  await agent.read(first, 'one', 'library');
  await base.must('POST', path + '/' + session.id + '/stop');
  const id = first.resident_id;
  assert.equal((await base.store.get('lives', { resident_id: id })).enabled, false);
  await base.must('POST', '/api/life', { residents: [id], enabled: true, grant: 7 });
  const second = await base.must('POST', path, { ...options, resident_ids: [id], step_limit: 1 });
  const auth = await successful(base.agent('', 'connect', { code: second.code }));
  const next = connection(base, auth.key, 'again');
  await next.read(await successful(next.next()), 'two', 'library');
  assert.equal((await base.store.get('lives', { resident_id: id })).remaining, 7);
  assert.equal((await base.must('GET', path + '/' + second.session.id)).session.steps_used, 1);
  assert.equal((await base.admin('POST', path, { ...options, grant: 0 })).status, 422);
});
