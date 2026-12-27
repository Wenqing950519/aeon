// One step, two ways to take it. Exercise the actual endpoints with an in-memory store and a controlled clock.
import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { audienceOf } from '../public/js/pages/connect-words.mjs';
import { openCopies } from '../scripts/copies.mjs';
import { makeCopy, restoreCopy } from '../src/core/copies.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';
import { smallPage } from './small-page.mjs';

function page(base, id) {
  const path = '/api/residents/' + id + '/life';
  const post = (action, input = {}) => base.must('POST', path + '/' + action, input);
  const text = JSON.stringify({ kind: 'reflect', intent: '想想今天做了什麼', reason: '留點時間整理' });
  return {
    open: () => post('prompt'), close: () => post('leave'),
    choose: (revision) => post('paste', { revision, text }),
    save: (revision) => post('paste', { revision, skip: true }),
    detail: () => base.must('GET', path),
    configure: (options) => base.must('POST', '/api/life', { residents: [id], ...options }),
  };
}

async function invite(base, id) {
  const scope = { type: 'life', resident_id: id };
  const { secret } = await base.must('POST', '/api/keys', { scope, label: '來訪', start: { residents: [id], steps: 4 } });
  const visitor = connection(base, secret, 'visitor');
  return { check: () => successful(base.agent(secret, 'status')), take: () => successful(visitor.next()) };
}

async function expectBusy(base, hand, visitor) {
  const { life } = await hand.detail();
  const { residents } = await base.must('GET', '/api/life');
  const home = (await base.must('GET', '/api/home')).residents;
  const status = await visitor.check();
  const taken = await visitor.take();
  assert.equal(taken.status, 'busy');
  assert.deepEqual([status.life.ready, status.life.unconfirmed, status.life.held.length], [0, 0, 0]);
  assert.ok(status.next_steps.includes(taken.until), 'status gives the same deadline as the attempted visit');
  assert.deepEqual(home.by_status, { busy: 1 });
  for (const row of [life, residents[0], home.latest[0]]) {
    assert.equal(row.status, 'busy');
    assert.equal(row.lease_until, taken.until);
    assert.match(row.connection.client, /貼/);
  }
}

for (const initial of [null, { enabled: true }, { enabled: false, grant: 2 }, { enabled: true, grant: 5 }]) {
  test('a new connection waits for the answer already on its way, from ' + JSON.stringify(initial), async (t) => {
    const base = openBase(t);
    const [id] = await addResidents(base.ctx, 1);
    const hand = page(base, id);
    if (initial) await hand.configure(initial);
    const before = await base.must('GET', '/api/aeon/export');
    const first = await hand.open();
    assert.equal(first.stage, 'choose');
    const after = await base.must('GET', '/api/aeon/export');
    assert.equal(after.fingerprint, before.fingerprint, 'looking alone changes no record in a backup');
    const visitor = await invite(base, id);
    const steps = Math.max(4, initial?.grant ?? 0);
    await expectBusy(base, hand, visitor);
    const again = await hand.open();
    assert.equal(again.prompt, first.prompt);
    const review = await hand.choose(first.revision);
    await hand.configure({ social: true });
    await expectBusy(base, hand, visitor);
    assert.equal((await hand.save(review.revision)).stage, 'saved');
    assert.equal((await visitor.check()).life.ready, 1);
    const next = await visitor.take();
    assert.deepEqual([next.status, next.remaining, next.revision], ['ok', steps, 2]);
  });
}

test('closing a preview lets the connection in immediately', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const hand = page(base, id);
  await hand.open();
  const visitor = await invite(base, id);
  assert.equal((await visitor.take()).status, 'busy');
  await hand.close();
  assert.equal((await visitor.check()).life.ready, 1);
  assert.equal((await visitor.take()).status, 'ok');
});

test('a preview has a fixed end even after reopening and changing the wait time', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const hand = page(base, id);
  const wait = (lease_minutes) => base.must('POST', '/api/aeon/settings', { lease_minutes });
  await wait(3);
  await hand.open();
  const visitor = await invite(base, id);
  base.clock.minutes(2);
  await hand.open();
  await wait(30);
  assert.equal((await visitor.take()).status, 'busy');
  base.clock.minutes(1);
  assert.equal((await visitor.check()).life.ready, 1);
  assert.equal((await visitor.take()).status, 'ok');
  assert.equal((await hand.open()).stage, 'busy');
});

test('a pending choice by hand keeps its place when a connection starts a resident with no steps', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const hand = page(base, id);
  await hand.configure({ enabled: true });
  const review = await hand.choose((await hand.open()).revision);
  const audience = audienceOf(await base.must('GET', '/api/life'), { person: id });
  assert.equal(audience.idle.length, 1, 'the form offers the steps that will be given');
  const visitor = await invite(base, id);
  await expectBusy(base, hand, visitor);
  assert.equal((await hand.save(review.revision)).stage, 'saved');
  assert.equal((await visitor.take()).remaining, 4);
});

test('looking at the sample can still be undone, with no life, activity or stray session', async (t) => {
  const base = openBase(t);
  const { residents: [id] } = await base.must('POST', '/api/aeon/seed-demo', {});
  const seen = await base.store.get('changes', { id: 'aeon' });
  const before = await base.store.get('changes', { id: 'contents' });
  await page(base, id).open();
  assert.deepEqual(await base.store.get('changes', { id: 'contents' }), before);
  assert.notDeepEqual(await base.store.get('changes', { id: 'aeon' }), seen);
  assert.equal(await base.store.count('lives', {}), 0);
  const answer = await base.must('POST', '/api/aeon/clear-demo', {});
  assert.deepEqual(answer, { removed: { worlds: 3, residents: 6 }, kept: [] });
  assert.equal(await base.store.count('life_sessions', {}), 0);
});

test('another resident stays available and backup restores no preview', async (t) => {
  const base = openBase(t);
  const [first, second] = await addResidents(base.ctx, 2);
  await page(base, first).open();
  await base.must('POST', '/api/life', { residents: [first, second], steps: 3 });
  const all = await base.key({ type: 'life' });
  assert.equal((await successful(base.agent(all, 'status'))).life.ready, 1);
  const visit = connection(base, all, 'all');
  assert.equal((await successful(visit.next())).resident_id, second);
  const backup = await base.must('GET', '/api/aeon/export');
  assert.equal(backup.tables.life_sessions, undefined);
  const restored = openBase(t);
  await restored.must('POST', '/api/aeon/import', { backup });
  assert.equal((await (await invite(restored, first)).take()).status, 'ok');
});

// Force the other request to commit after the first request's reads but before its writes, as on two workers.
for (const first of ['hand', 'connection']) {
  test('only the first commit takes the step, first was ' + first, async (t) => {
    const base = openBase(t);
    const [id] = await addResidents(base.ctx, 1);
    const hand = page(base, id);
    const visitor = await invite(base, id);
    const { commit } = base.store;
    base.store.inTurn = null;
    let won;
    base.store.commit = async (batch) => {
      if (batch.some(({ table, op }) => table === 'life_sessions' && op === 'insert')) {
        base.store.commit = commit;
        won = first === 'hand' ? (await hand.open()).stage : (await visitor.take()).status;
      }
      return commit(batch);
    };
    const late = first === 'hand' ? (await visitor.take()).status : (await hand.open()).stage;
    assert.deepEqual([won, late], [first === 'hand' ? 'choose' : 'ok', 'busy']);
    assert.equal((await visitor.check()).life.held.length, first === 'hand' ? 0 : 1);
  });
}

test('only connections that can resume the approved web page appear as helpers', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const hand = page(base, id);
  const url = 'https://library.example.com/hours';
  await hand.configure({ enabled: true, grant: 2, web_sources: [url] });
  await base.key({ type: 'life', resident_id: id }, 'offline');
  const reader = connection(base, await base.key({ type: 'life_web', resident_id: id }, 'reader'), 'web', { capabilities: ['web'] });
  const place = await successful(reader.next());
  await successful(reader.prepare(place, 'book', url, { kind: 'web' }));
  base.clock.minutes(30);
  async function expected(names) {
    for (const result of [await hand.detail(), await base.must('GET', '/api/life')]) {
      assert.equal(result.helpers.total, names.length);
      assert.deepEqual(result.helpers.named.map(({ label }) => label), names);
    }
  }
  await expected(['reader']);
  assert.equal((await successful(reader.next())).pending.can_resume, true);
  assert.equal((await successful(reader.next({ capabilities: ['offline'] }))).pending.can_resume, false);
  await expected([]);
  base.clock.minutes(30);
  await expected(['reader']);
  await hand.configure({ web_sources: [] });
  await expected([]);
  assert.equal((await successful(reader.next())).pending.can_resume, false);
});

test('a local restore drops the preview but preserves a same-named visit and its spent steps', async (t) => {
  const folder = mkdtempDisposableSync(join(tmpdir(), 'aeon-preview-'));
  t.after(() => folder.remove());
  const base = openBase(t, openSqliteStore(':memory:'));
  const [id] = await addResidents(base.ctx, 1);
  const hand = page(base, id);
  await hand.configure({ steps: 3 });
  base.ctx.copies = openCopies(folder.path, base.ctx.now);
  const { copies: [copy] } = await makeCopy(base.ctx);
  const visit = { key_id: 'paste', request_id: id, used: 1, step_limit: 1, created_at: new Date(base.clock.now).toISOString() };
  await base.store.commit([{ op: 'insert', table: 'life_sessions', row: visit }]);
  await hand.open();
  await hand.close();
  assert.deepEqual(await base.store.list('life_sessions'), [visit]);
  await hand.open();
  assert.equal((await hand.detail()).life.status, 'busy');
  await restoreCopy(base.ctx, copy.name);
  assert.equal((await hand.detail()).life.status, 'ready');
  assert.deepEqual(await base.store.list('life_sessions'), [visit]);
});

test('pausing the district releases a preview just as it releases a connected visit', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const visitor = await invite(base, id);
  await page(base, id).open();
  assert.equal((await visitor.take()).status, 'busy');
  await base.must('POST', '/api/aeon/pause', { reason: '暫停一下' });
  await base.must('POST', '/api/aeon/resume');
  assert.equal((await visitor.take()).status, 'ok');
});

test('activity settings explain whose visit continues and whose will stop', async (t) => {
  smallPage();
  const { editLife, nextReason } = await import('../public/js/pages/life-controls.mjs');
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const visitor = await invite(base, id);
  const hand = page(base, id);
  const settings = async () => {
    const { life } = await hand.detail();
    const panel = editLife({}, life);
    const words = [nextReason(life), panel.node.textContent];
    panel.close();
    return words;
  };
  await hand.open();
  const [why, notice] = await settings();
  assert.match(why, /用聊天 AI 貼一次/);
  assert.doesNotMatch(notice, /它會先停下來/);
  await hand.close();
  await visitor.take();
  const [now, warning] = await settings();
  assert.match(now, /visitor/);
  assert.match(warning, /它會先停下來/);
});

test('a saved answer frees the resident even if the response never reaches the page', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const hand = page(base, id);
  const visitor = await invite(base, id);
  const review = await hand.choose((await hand.open()).revision);
  const { commit } = base.store;
  let afterSave;
  base.store.commit = async (batch) => {
    await commit(batch);
    if (batch.some(({ table, patch }) => table === 'life_actions' && patch?.receipt)) {
      afterSave = (await hand.detail()).life.status;
    }
  };
  assert.equal((await hand.save(review.revision)).stage, 'saved');
  assert.equal(afterSave, 'ready', 'there is no window after saving in which a crash can leave the visit held');
  await hand.open();
  assert.equal((await hand.save(review.revision)).stage, 'saved');
  assert.equal((await visitor.take()).status, 'busy', 'recovering a receipt does not free a later visit');
  const backup = await base.must('GET', '/api/aeon/export');
  assert.equal((await base.must('POST', '/api/verify', backup)).ok, true);
});
