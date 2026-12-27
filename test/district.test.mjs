import assert from 'node:assert/strict';
import { test } from 'node:test';
import { material, opportunities } from '../src/core/district.mjs';
import { firstMorning, successful } from './life-helpers.mjs';

const issues = (packet) => packet.notices.filter((entry) => entry.issue != null);

test('new local issues follow confirmed experience, with stable sources across distinct handoffs and replays', async (t) => {
  const { base, key, detail } = await firstMorning(t);
  const a = await key('home');
  const first = await successful(a.next());
  const [article] = issues(first);
  assert.ok(article);
  assert.equal(article.available.length, 2);
  const [one, two] = article.available;
  assert.ok(!JSON.stringify(first).includes(material(one).text));
  await a.read(first, 'look', one);
  const next = await successful(a.next());
  assert.ok(next.next_options.includes(two));
  const second = await a.read(next, 'check', two);
  await successful(a.yieldLife(second));
  base.clock.minutes(7 * 24 * 60);
  assert.equal((await detail()).life.completed, 2);
  const b = await key('visitor');
  const fresh = await successful(b.next());
  assert.ok(issues(fresh).some((n) => n.issue > article.issue));
  assert.equal(fresh.evidence[0].observed, material(two).text);
  assert.equal(fresh.preferences[0].support + fresh.preferences[0].counter, 1);
  assert.equal((await b.prepare(fresh, 'future', 'issue-9999-a')).status, 422);
  const backup = await base.must('GET', '/api/aeon/export');
  await base.must('POST', '/api/aeon/import', { backup, replace: true });
  assert.equal((await detail()).actions[0].result.observed, material(two).text);
});

test('long-lived neighborhoods keep bounded packets, new issues and reproducible links', () => {
  const seen = new Map();
  for (let completed = 0; completed < 1200; completed += 2) {
    const life = { preferences: [], remaining: 4, completed, revision: completed * 2, run_id: 'river' };
    const packet = opportunities(life);
    assert.deepEqual(packet, opportunities(life));
    assert.ok(packet.notices.length <= 12);
    for (const notice of issues(packet)) {
      assert.ok(notice.titles.every(Boolean));
      for (const source of notice.available) {
        const doc = material(source);
        assert.ok(doc.links.every((id) => material(id)));
        assert.equal(doc.notice, notice.id);
        if (seen.has(source)) assert.deepEqual(seen.get(source), doc);
        seen.set(source, doc);
      }
    }
  }
  assert.ok(seen.size >= 1200);
  for (const bad of ['issue-00-a', 'issue-1-c', 'issue--1-b', 'issue-99999999999999999999-a', 'issue-1-a?x']) {
    assert.equal(material(bad), undefined);
  }
});
