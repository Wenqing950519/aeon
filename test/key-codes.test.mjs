import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORIGIN, addResidents, openBase } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

const DAY = 24 * 60;

const issue = (base, body = {}) => base.must('POST', '/api/keys', { label: '小陳的 AI', scope: { type: 'all' }, ...body });
const row = (base, { key }) => base.store.get('keys', { id: key.id });
const stateOf = async (base, { key }) => (await base.must('GET', '/api/keys')).keys.find(({ id }) => id === key.id).status;

async function connect(base, code, more = {}) {
  const response = await base.handle(new Request(`${ORIGIN}/agent/v1/connect`, { method: 'POST', headers: { 'user-agent': 'some-tool' }, body: JSON.stringify({ code, ...more }) }));
  const text = await response.text();
  return { status: response.status, type: response.headers.get('content-type'), text, body: text.startsWith('{') ? JSON.parse(text) : null };
}

test('a code is traded for its key once, however it was typed', async (context) => {
  const base = openBase(context);
  const made = await issue(base);
  assert.match(made.code, /^[a-z2-7]{5}(-[a-z2-7]{5}){3}$/);
  assert.match(made.secret, /^aeon_[a-z2-7]{32}$/);
  assert.equal(made.key.status, 'waiting');

  const { status, body } = await connect(base, ` ${made.code.replaceAll('-', ' ').toUpperCase()} `, { client: 'My tool', model: 'M1' });
  assert.equal(status, 200);
  assert.deepEqual([body.key, body.id, body.label, body.scope.type], [made.secret, made.key.id, '小陳的 AI', 'all']);
  assert.equal((await base.agent(body.key, 'status')).status, 200);
  assert.match(body.next_steps, /Then call next\.$/);

  const [shown] = (await base.must('GET', '/api/keys')).keys;
  assert.deepEqual([shown.status, shown.code_until, shown.last_client, shown.last_model], ['active', null, 'My tool', 'M1'], 'the admin sees who is in, also after a request that names nobody');
  const again = await connect(base, made.code);
  assert.deepEqual([again.status, again.body.error.code], [409, 'code_used']);
  assert.match(again.body.next_steps, /maybe by somebody else.*see who uses it.*重新拿代碼/);
  assert.deepEqual((await connect(base, 'aaaaa-bbbbb-ccccc-ddddd')).body.error.code, 'code_unknown');
  assert.equal((await connect(base, '')).body.error.code, 'invalid_input');
  const life = await issue(base, { scope: { type: 'life' } });
  assert.match((await connect(base, life.code)).body.next_steps, /Then call life_next\.$/);
});

test('what is stored gives away neither the code nor the key, and the used code leaves nothing to work with', async (context) => {
  const base = openBase(context);
  const made = await issue(base);
  const stored = JSON.stringify(await row(base, made));
  for (const secret of [made.secret, made.code, made.code.replaceAll('-', '')]) assert.ok(!stored.includes(secret));
  assert.ok((await row(base, made)).code_salt);
  await connect(base, made.code);
  assert.equal((await row(base, made)).code_salt, null);
  assert.ok(!JSON.stringify(await base.must('GET', '/api/aeon/events')).includes(made.code));
});

test('a code runs out after three days, and never outlives or revives its key', async (context) => {
  const base = openBase(context);
  const [late, short, taken] = [await issue(base), await issue(base, { days: 1 }), await issue(base)];
  assert.equal(short.key.code_until, short.key.expires_at);
  await base.must('POST', `/api/keys/${taken.key.id}/revoke`);
  assert.equal((await connect(base, taken.code)).body.error.code, 'key_revoked');
  base.clock.minutes(DAY);
  assert.equal((await connect(base, short.code)).body.error.code, 'key_expired');
  base.clock.minutes(2 * DAY);
  const refused = await connect(base, late.code);
  assert.deepEqual([refused.status, refused.body.error.code], [410, 'code_expired']);
  assert.deepEqual([await stateOf(base, late), await stateOf(base, short), await stateOf(base, taken)], ['late', 'expired', 'revoked']);
});

test('a connection that made all its choices is one no longer, but may still finish the last of them', async (context) => {
  const { base, id, detail } = await firstMorning(context);
  const made = await issue(base, { scope: { type: 'life', resident_id: id }, step_limit: 1 });
  const ai = connection(base, made.secret, 'one', { resident_id: id });
  assert.equal(await stateOf(base, made), 'waiting');
  const packet = await successful(ai.next());
  assert.equal(await stateOf(base, made), 'active', 'an AI that got the key without a code is in as well');
  await successful(ai.prepare(packet, 'look', 'roster'));
  assert.equal(await stateOf(base, made), 'spent');
  assert.equal((await detail()).helpers.total, 1, 'the step that waits to be finished is still for this one');
  assert.equal((await successful(ai.next())).pending.action_id, 'look');
  assert.equal((await successful(ai.next({ request_id: 'too-soon' }))).status, 'busy', 'the step is kept for the visit that began it');
  base.clock.minutes(60);
  const later = await successful(ai.next({ request_id: 'later' }));
  assert.equal(later.pending.action_id, 'look');
  await successful(ai.commit({ ...later, action_id: 'look' }, { outcome: 'unknown' }));
  assert.deepEqual([await stateOf(base, made), (await detail()).helpers.total], ['spent', 0]);
  await base.must('POST', `/api/keys/${made.key.id}/revoke`);
  assert.equal(await stateOf(base, made), 'revoked', 'what is over for good comes first');
});

test('of two that send the same code at the same moment, one gets the key', async (context) => {
  const base = openBase(context);
  const { code } = await issue(base);
  const answers = await Promise.all([connect(base, code), connect(base, code), connect(base, code)]);
  assert.deepEqual(answers.map(({ status }) => status).toSorted((a, b) => a - b), [200, 409, 409]);
});

test('moving a key to another place cuts off the old one and keeps the work it holds', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/tasks', { title: '寫一段介紹', brief: '寫三句話。' });
  const old = await issue(base);
  const { body: held } = await base.agent(old.secret, 'next');

  const refused = await base.admin('POST', `/api/keys/${old.key.id}/renew`);
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'key_in_use'], 'somebody is in, so a person has to say that they may be cut off');
  assert.equal((await base.agent(old.secret, 'status')).status, 200);
  const moved = await base.must('POST', `/api/keys/${old.key.id}/renew`, { cut_off: true });
  assert.deepEqual([moved.key.id, moved.key.label, moved.key.expires_at, moved.key.status], [old.key.id, old.key.label, old.key.expires_at, 'waiting']);
  assert.notEqual(moved.secret, old.secret);
  assert.equal(moved.key.last_seen, null, 'nobody is in with the new key yet, so the page waits for somebody again');
  assert.equal((await base.agent(old.secret, 'status')).body.error.code, 'invalid_key');
  assert.equal((await connect(base, old.code)).body.error.code, 'code_unknown', 'the first code went with the first key');

  const { body } = await connect(base, moved.code);
  assert.equal(body.key, moved.secret);
  assert.equal((await base.agent(body.key, 'next')).body.task.id, held.task.id);
  const kinds = (await base.must('GET', '/api/aeon/events')).events.map(({ kind }) => kind);
  assert.deepEqual(kinds.filter((kind) => kind.startsWith('key_')), ['key_created', 'key_renewed', 'key_connected']);

  await base.must('POST', `/api/keys/${old.key.id}/revoke`);
  assert.equal((await base.admin('POST', `/api/keys/${old.key.id}/renew`, { cut_off: true })).body.error.code, 'key_revoked');
});

test('curl gets a settings file of its own, so that nobody has to read the key', async (context) => {
  const base = openBase(context);
  const made = await issue(base);
  const { status, type, text } = await connect(base, made.code, { format: 'curl' });
  assert.deepEqual([status, type, text], [200, 'text/plain; charset=utf-8', `header = "Authorization: Bearer ${made.secret}"\n`]);
});

test('no text for a conversation holds a key, for any kind of work', async (context) => {
  const base = openBase(context);
  const [resident] = await addResidents(base.ctx, 1);
  for (const scope of [{ type: 'all' }, { type: 'assignment' }, { type: 'life' }, { type: 'life_web', resident_id: resident }]) {
    const { secret, code, recipes } = await issue(base, { scope });
    const prompt = recipes.find(({ surface }) => surface === 'prompt');
    const runner = recipes.find(({ surface }) => surface === 'runner');
    for (const recipe of [prompt, runner]) {
      assert.ok(JSON.stringify(recipe).includes(code), recipe.surface);
      assert.ok(!JSON.stringify(recipe).includes(secret), recipe.surface);
    }
  }
});
