// One installation, two spaces. The admin moves a whole backup explicitly. Agent requests
// carry only the connection, so they must still follow the space that issued it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORIGIN, addResidents, openBase } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

const reading = '青竹航運提供低溫運輸，每週五出航。';
const writing = '私人手記，回程時去看潮汐。';

async function educate(base, [reader, peer]) {
  const post = (path, body) => base.must('POST', '/api/' + path, body);
  const { book } = await post('library', { title: '航班說明', text: reading });
  const { corpus } = await post('corpora', { name: '航運教材', book_ids: [book.id] });
  const { code, session } = await post('explorations', { resident_ids: [reader, peer], grant: 8, minutes: 20, social: true });
  const { key } = await successful(base.agent('', 'connect', { code }));
  const discover = async (id, tool, result = () => ({})) => {
    const visitor = connection(base, key, 'visit-' + tool.action, { resident_id: id });
    const step = await successful(visitor.prepare(await successful(visitor.next()), tool.action, undefined, { kind: 'discover', tool }));
    const receipt = await successful(visitor.commit(step, result(step)));
    await successful(visitor.yieldLife(receipt));
    return receipt;
  };
  const studied = await discover(reader, { action: 'library', book_id: book.id }, ({ material }) => ({
    lesson: { text: '採買前先核對船期。', page_ref: material.page_ref, ops: [
      { kind: 'belief', subject: '採買', score: 4, confidence: 87 },
      { kind: 'impression', subject: '青竹', score: -1, confidence: 52 },
    ] },
  }));
  await discover(reader, { action: 'note', title: '返航', text: writing });
  const invite = await discover(peer, { action: 'invite', to: reader, text: '我來整理上個月的準點率，好嗎？' });
  const replied = await discover(reader, { action: 'reply', thread: invite.discovery.thread, answer: 'accept', text: '好，謝謝。' }, () => ({
    lesson: { text: '對方願意提供資料。', ops: [{ kind: 'relation', subject: 'peer', score: 3, confidence: 61 }] },
  }));
  await post('explorations/' + session.id + '/stop', {});
  const ids = [studied.lesson.id, replied.lesson.id];
  assert.equal((await post('lessons/review', { ids, decision: 'approve' })).done, 2);
  const { snapshot } = await post('residents/' + reader + '/snapshots', { corpus_id: corpus.id });
  assert.equal(snapshot.life.corpus_hash, corpus.corpus_hash);
  return { corpus, snapshot };
}

async function emptySpace(base) {
  const { space } = await base.must('POST', '/api/spaces', { name: '另一個港口' });
  return async (path, body) => {
    const response = await base.handle(new Request(ORIGIN + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body),
      headers: { origin: ORIGIN, 'x-aeon': '1', 'x-aeon-space': space.id },
    }));
    const data = await response.json();
    assert.equal(response.status, 200, path + ' ' + data.error?.message);
    return data;
  };
}

test('a whole epoch restored into an empty space retains private work, the chosen reading and all ledgers without sharing access or future decisions', async (t) => {
  const base = openBase(t);
  const residents = await addResidents(base.ctx, 2);
  const [reader, peer] = residents;
  const { corpus, snapshot } = await educate(base, residents);
  const original = await base.key();
  const download = () => base.must('GET', '/api/aeon/export');
  const backup = await download();
  assert.ok(!Object.hasOwn(backup.tables, 'keys') && !JSON.stringify(backup).includes(original));
  const fork = await emptySpace(base);
  assert.deepEqual((await fork('residents')).residents, []);
  await fork('aeon/import', { backup });
  assert.deepEqual((await fork('keys')).keys, []);
  const { tables } = await fork('aeon/export');
  assert.equal(tables.works[0].value.text, writing);
  assert.equal(tables.social_relations[0].subject, peer);
  for (const name of ['library_books', 'library_pages', 'library_marks', 'works', 'corpora', 'corpus_pages',
    'resident_beliefs', 'entity_impressions', 'social_relations', 'snapshots']) {
    assert.ok(tables[name].length, name);
    assert.deepEqual(tables[name], backup.tables[name], name);
  }

  const research = { condition: 'full', snapshots: { [reader]: snapshot.id }, learning: true };
  const { world, people } = await fork('worlds', { name: '快船', purpose: '向青竹航運採買服務', template: 'harbor', seed: 7, max_rounds: 1, residents, research });
  await fork('worlds/' + world.id + '/start', {});
  assert.equal((await successful(base.agent(original, 'next'))).task, null);
  const { secret } = await fork('keys', { label: '港口', scope: { type: 'world', world_id: world.id } });
  const play = (op, body) => successful(base.agent(secret, op, body));
  const first = await play('next');
  assert.notEqual(first.you.resident_id, reader);
  assert.equal(first.you.resident_id, people[0].resident_id);
  const { beliefs, impressions, relations, corpus: assigned } = first.you.experience;
  assert.deepEqual([assigned.corpus_id, assigned.corpus_hash, assigned.excerpts[0].text], [corpus.id, corpus.corpus_hash, reading]);
  assert.deepEqual([beliefs[0].subject, beliefs[0].score, impressions[0].subject, impressions[0].score], ['採買', 4, '青竹', -1]);
  assert.deepEqual([relations[0].seat, relations[0].score], [people[1].seat, 3]);
  assert.ok(!JSON.stringify(first).includes(writing));
  const act = (packet) => play('act', { task_id: packet.task.id, action: { kind: 'buy', quantity: 1 } });
  await act(first);
  const second = await play('next');
  assert.equal(second.you.seat, relations[0].seat);
  assert.equal(second.you.experience, undefined);
  await act(second);
  const { lesson_id: learned } = await play('lesson', { task_id: first.task.id, text: '下一輪另找供應商。' });
  await fork('lessons/' + learned + '/review', { decision: 'approve' });
  assert.ok((await fork('residents/' + first.you.resident_id)).memory.items.some((item) => item.id === learned));
  assert.equal((await fork('verify', await fork('worlds/' + world.id + '/export'))).ok, true);
  assert.equal((await download()).fingerprint, backup.fingerprint);
});
