// Sustained exercise of the public HTTP surface. In-memory stores only, no accounts,
// network, files, real model or timer. Advance a separate clock after each receipt.
import assert from 'node:assert/strict';
import { explore } from './demo-decisions.mjs';
import { seededRng } from '../src/core/random.mjs';
import { openBase } from '../test/helpers.mjs';
import { successful } from '../test/life-helpers.mjs';

const size = 48;
const rounds = 24;
const block = size * 8;
const dice = seededRng('district-soak-v1');
const random = () => dice.int(1e6) / 1e6;

async function colony(base) {
  const residents = [];
  for (let i = 0; i < size; i++) {
    const profile = { name: '居民' + (i + 1), ...(i % 2 && { persona: '我關心河岸與老街的行人安全，喜歡到現場走走。' }) };
    const { resident } = await base.must('POST', '/api/residents', profile);
    residents.push(resident.id);
  }
  await base.must('POST', '/api/life', { residents, grant: rounds, social: true, enabled: true });
}

async function migrate(old, secret, expected) {
  const before = await old.must('GET', '/api/life');
  const backup = await old.must('GET', '/api/aeon/export');
  assert.equal(backup.tables.life_actions.length, expected);
  assert.ok(!('keys' in backup.tables || 'life_sessions' in backup.tables));
  assert.ok(!JSON.stringify(backup).includes(secret));
  const next = openBase();
  next.ctx.random = old.ctx.random;
  next.clock.now = old.clock.now;
  old.store.close();
  await next.must('POST', '/api/aeon/import', { backup });
  assert.equal((await next.agent(secret, 'status')).status, 401);
  const restored = await next.must('GET', '/api/life');
  assert.deepEqual(restored, before);
  return next;
}

async function exercise(base, stage) {
  const { secret } = await base.must('POST', '/api/keys', { label: '輪班' + stage, scope: { type: 'life' }, step_limit: block });
  const send = (op, body) => successful(base.agent(secret, 'life_' + op, body));
  const onSaved = (receipt) => {
    assert.ok(receipt.accepted && !receipt.replayed);
    base.clock.minutes(2);
  };
  const visit = await explore(send, { steps: block, random, onSaved });
  assert.deepEqual(visit, { saved: block, status: 'complete' });
  const { keys } = await base.must('GET', '/api/keys');
  assert.equal(keys.length, 1);
  assert.equal(keys[0].steps_used, block);
  const rows = await base.store.list('lives');
  assert.equal(rows.length, size);
  for (const row of rows) {
    assert.equal(row.remaining, rounds - stage * block / size);
    assert.equal(row.completed, rounds - row.remaining);
    assert.ok(!row.owner && !row.pending_id);
  }
  return migrate(base, secret, block * stage);
}

async function verify(base) {
  const { residents } = await base.must('GET', '/api/life');
  const actions = await base.store.list('life_actions');
  const unique = new Set(actions.map((step) => step.action_id)).size;
  assert.equal(unique, size * rounds);
  assert.equal(await base.store.count('tasks'), 0);
  assert.equal(await base.store.count('worlds'), 0);
  assert.ok(residents.every((person) => person.status === 'budget_end'));
  const stats = {
    goals: 0, interests: 0, mutual_links: 0,
    residents: residents.length, steps_each: rounds, steps: unique, assignments: 0,
    restores: size * rounds / block, distinct_sources: new Set(actions.map((step) => step.result.source)).size,
    shared: actions.filter((step) => step.published).length, followed: actions.filter((step) => step.reply_to).length,
    comparable: actions.filter((step) => step.preference).length,
    both_approaches: residents.filter((row) => row.preferences.some((p) => p.support && p.counter)).length,
  };
  assert.ok(stats.shared && stats.followed && stats.comparable && stats.both_approaches);
  const issues = new Set(actions.map((step) => step.read_source?.match(/^issue-(\d+)-/)?.[1]).filter(Boolean));
  stats.issues_seen = issues.size;
  assert.ok(stats.distinct_sources > 30, 'The community has stopped discovering new material. ' + JSON.stringify(stats));
  for (const person of residents) {
    const found = [];
    let cursor;
    do {
      const url = '/api/residents/' + person.resident_id + '/life?limit=7' + (cursor ? '&before=' + cursor : '');
      const page = await base.must('GET', url);
      if (!cursor) {
        stats.goals += Number(Boolean(page.growth.goal)) + page.growth.history.length;
        stats.interests += page.growth.interests.length;
        stats.mutual_links += page.growth.relationships.filter((r) => r.mutual).length;
      }
      found.push(...page.actions.map(({ step }) => step));
      cursor = page.next_before;
    } while (cursor && found.length <= rounds);
    assert.deepEqual(found, Array.from({ length: rounds }, (_, i) => rounds - i));
  }
  console.log(JSON.stringify(stats));
}

let instance = openBase();
await colony(instance);
for (let stage = 1; stage <= size * rounds / block; stage++) instance = await exercise(instance, stage);
await verify(instance);
instance.store.close();
