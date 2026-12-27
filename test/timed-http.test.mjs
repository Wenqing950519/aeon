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
