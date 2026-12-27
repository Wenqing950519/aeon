import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { TABLES } from '../src/store/schema.mjs';
import { WRITE } from '../src/store/sql.mjs';
import { openBase, reprint } from './helpers.mjs';
import { connection, firstMorning, identify, successful } from './life-helpers.mjs';

const original = JSON.parse(readFileSync(new URL('./fixtures/legacy-aeon.json', import.meta.url)));
const restore = (base, backup) => base.must('POST', '/api/aeon/import', { backup });
const legacyId = original.tables.residents[0].id;

test('opening a database made with the first migration twice adds no automatic participants or new world history', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'aeon-upgrade-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'legacy.sqlite');
  const db = new DatabaseSync(path);
  db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  for (const [table, rows] of Object.entries(original.tables)) {
    // Only the columns this database had then.
    const known = db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(({ name }) => name);
    const kept = Object.keys(TABLES[table]).map((name, index) => ({ name, index })).filter(({ name }) => known.includes(name));
    const insert = db.prepare(`INSERT INTO ${table} (${kept.map(({ name }) => name)}) VALUES (${kept.map(() => '?')})`);
    for (const row of rows) {
      const { params } = WRITE.insert({ table, row });
      insert.run(...kept.map(({ index }) => params[index]));
    }
  }
  db.close();
  for (let count = 0; count < 2; count += 1) {
    const store = openSqliteStore(path);
    assert.deepEqual(await store.list('seats'), original.tables.seats);
    assert.deepEqual(await store.list('events'), original.tables.events);
    assert.equal(await store.count('lives'), 0);
    store.close();
  }
});

test('a real first-release backup retains frozen memory, pending review, and a replayable world', async (t) => {
  const base = openBase(t);
  await restore(base, original);
  const [world] = original.tables.worlds;
  const { residents } = await base.must('GET', '/api/life');
  assert.deepEqual([residents[0].status, residents[0].remaining], ['closed', 0]);
  assert.equal((await base.must('GET', `/api/lessons?resident=${legacyId}`)).lessons[0].status, 'pending');
  const { task, you } = await successful(base.agent(await base.key(), 'next'));
  assert.equal(task.id, original.tables.tasks[0].id);
  assert.equal(you.memory.version_id, original.tables.seats[0].memory_version);
  const record = await base.must('GET', `/api/worlds/${world.id}/export`);
  assert.equal((await base.must('POST', '/api/verify', record)).ok, true);
  const broken = structuredClone(original);
  broken.tables.residents[0].name = '篡改';
  assert.equal((await base.admin('POST', '/api/aeon/import', { backup: broken, replace: true })).status, 422);
});

// A life is replayed when it comes back, so a goal that AEON worded itself has to come out the way it was worded then.
test('a real backup from before goals were worded differently comes back, keeps its words, and goes on with the new ones', async (t) => {
  const backup = JSON.parse(readFileSync(new URL('./fixtures/goal-backup.json', import.meta.url)));
  const base = openBase(t);
  await restore(base, backup);
  const [{ resident_id: id }] = backup.tables.lives;
  const goal = async () => (await base.must('GET', `/api/residents/${id}/life`)).growth.goal.text;
  assert.equal(await goal(), '查閱「教室收費表」來追查問題外殼呢？');
  const a = connection(base, await base.key({ type: 'life', resident_id: id }), 'after');
  await a.read(await successful(a.next()), 'three', 'radio', { goal: { action: 'drop' } });
  await base.must('POST', '/api/life', { residents: [id], grant: 1 });
  await a.read(await successful(a.next({ request_id: 'more' })), 'four', 'studio', { open_question: '木料多少錢？' });
  assert.equal(await goal(), '帶著這個問題去看「市集攤位」：木料多少錢？');
  await restore(openBase(t), await base.must('GET', '/api/aeon/export'));
});

async function beforeBackup(t) {
  const setup = await firstMorning(t);
  const { base, id, key } = setup;
  const a = await key('before');
  const first = await a.read(await successful(a.next()), 'one', 'radio', { open_question: '外殼呢？', lesson: { text: '木殼表面有裂縫。' } });
  await a.prepare(first, 'two', 'studio');
  const { snapshot } = await base.must('POST', `/api/residents/${id}/snapshots`, {});
  const research = { condition: 'full', snapshots: { [id]: snapshot.id } };
  await base.must('POST', '/api/worlds', { name: '保存副本', template: 'procurement', residents: [id], research });
  return { ...setup, backup: await base.must('GET', '/api/aeon/export') };
}

test('a new backup retains verified work and reservations but invalidates access', async (t) => {
  const { backup, id } = await beforeBackup(t);
  assert.equal(backup.format, 'aeon-backup-6');
  assert.equal(backup.tables.life_sessions, undefined);
  assert.equal(backup.tables.lives[0].owner, null);
  assert.equal(backup.tables.lives[0].session, null);
  const base = openBase(t);
  await restore(base, backup);
  assert.equal(await base.store.count('keys'), 0);
  const b = connection(base, await base.key({ type: 'life' }), 'after');
  const packet = await successful(b.next());
  assert.deepEqual([packet.resident_id, packet.remaining, packet.pending.action_id, packet.evidence[0].action_id], [id, 18, 'two', 'one']);
  assert.equal((await base.store.get('life_actions', { action_id: 'one' })).receipt.revision, 2);
  assert.equal((await base.must('GET', `/api/residents/${id}/snapshots`)).branches.length, 1);
});

test('resealed backups with broken life or research relationships cannot replace any current data', async (t) => {
  const { base, backup } = await beforeBackup(t);
  const cases = [
    (x) => { x.lives = []; }, (x) => { x.lives[0].remaining += 1; }, (x) => { x.lives[0].pending_id = null; },
    (x) => { x.lives[0].preferences[0].counter = 42; }, (x) => { x.life_actions[0].result.observed = '假資料'; },
    (x) => { x.life_actions[0].receipt.remaining = 100; }, (x) => { x.snapshots[0].profile.name = '改名'; },
    (x) => { x.research_copies[0].source_id = x.research_copies[0].resident_id; },
    (x) => { x.seats[0].resident_id = x.lives[0].resident_id; },
    (x) => { x.research_copies.length = 0; }, (x) => { x.lives[0].web_sources = ['http://localhost/']; },
    (x) => { x.lives[0].open_question = '被替換的問題？'; }, (x) => { x.lives[0].web_question = '新問題？'; },
    (x) => { x.lives[0].generation += 1; }, (x) => { x.lives[0].enabled = false; },
    (x) => { x.lives[0].last.reason = '冒名寫下的理由'; }, (x) => { x.lives[0].wake_at = x.lives[0].created_at; },
    (x) => { x.lives[0].next_options = ['radio']; }, (x) => { x.lives[0].last_claim_at = null; },
    (x) => { x.life_actions[1].attempts = 2; }, (x) => { x.life_actions[1].author = 'other'; },
    (x) => { x.life_actions[0].id = 'other'; }, (x) => { x.life_actions[1].prepared_at = 'yesterday'; },
    (x) => { x.origins[0].profile.persona = '被換掉的個性'; }, (x) => { x.origins = []; },
    (x) => { x.lives[0].created_at = 'later'; }, (x) => { x.life_actions[0].reply_to = 'unknown'; },
    (x) => { x.memory_versions[0].items.push({ text: '不在原先的樣本中' }); },
    (x) => { x.memory_versions[1].parent_id = x.memory_versions[0].id; },
    (x) => { x.life_actions[0].read_source = 'swapped'; },
    (x) => { x.lessons = []; },
    (x) => { x.lessons[0].text = '這不是原本寫的心得。'; },
    (x) => { x.lessons[0].source.step = 2; },
    (x) => { x.lessons[0].resident_id = x.research_copies[0].resident_id; },
    (x) => { x.lessons[0].status = 'approved'; },
    (x) => { x.lessons[0].flags = ['outside_contact']; },
  ];
  const { lives: _, ...without } = backup.tables;
  assert.equal((await base.admin('POST', '/api/aeon/import', { backup: { ...backup, tables: without }, replace: true })).status, 422, 'a whole table is missing');
  for (const [index, change] of cases.entries()) {
    const tables = structuredClone(backup.tables);
    change(tables);
    const crafted = await reprint({ ...backup, tables });
    const answer = await base.admin('POST', '/api/aeon/import', { backup: crafted, replace: true });
    assert.equal(answer.status, 422, `case ${index}${JSON.stringify(answer.body.error)}`);
  }
  assert.equal((await base.must('GET', '/api/aeon/export')).fingerprint, backup.fingerprint);
});

test('life lessons keep both the proposal and the reviewed text after an independent restoration', async (t) => {
  const { base, id, key } = await firstMorning(t, { resident: { auto_approve: true } });
  const author = await key('writer');
  const propose = async (name, text) => author.read(await successful(author.next()), name, 'library', { lesson: { text } });
  const first = await propose('initial', '圖書館有晚間時段。');
  assert.equal(first.lesson.status, 'approved');
  await base.must('PATCH', `/api/residents/${id}`, { auto_approve: false });
  const edit = await propose('edit', '今天有開門。');
  const drop = await propose('reject', '今天沒開門。');
  await base.must('POST', `/api/lessons/${edit.lesson.id}/review`, { decision: 'approve', text: '開館時間要看日期。' });
  await base.must('POST', `/api/lessons/${drop.lesson.id}/review`, { decision: 'reject', note: '缺少依據' });
  const fresh = openBase(t);
  const backup = await base.must('GET', '/api/aeon/export');
  await restore(fresh, backup);
  const { memory } = await fresh.must('GET', `/api/residents/${id}`);
  const { lessons } = await fresh.must('GET', `/api/lessons?resident=${id}`);
  assert.deepEqual(lessons.map((lesson) => lesson.status), ['rejected', 'approved', 'approved']);
  assert.equal(lessons[1].text, '今天有開門。');
  assert.equal(memory.items[1].text, '開館時間要看日期。');
  assert.equal(memory.items[1].source.step, 2);
  backup.tables.lessons[1].final_text = '改掉已核准內容。';
  await reprint(backup);
  assert.equal((await fresh.admin('POST', '/api/aeon/import', { backup, replace: true })).status, 422);
});

test('life lessons approved together, or after having been declined, come back with a backup', async (t) => {
  const { base, id, key } = await firstMorning(t);
  const author = await key('writer');
  const propose = async (name, text) => (await author.read(await successful(author.next()), name, 'library', { lesson: { text } })).lesson.id;
  const ids = [await propose('one', '圖書館有晚間時段。'), await propose('two', '今天有開門。'), await propose('three', '門口有腳踏車架。')];
  assert.equal((await base.must('POST', '/api/lessons/review', { ids: ids.slice(0, 2), decision: 'approve' })).done, 2);
  await base.must('POST', `/api/lessons/${ids[2]}/review`, { decision: 'reject' });
  await base.must('POST', `/api/lessons/${ids[2]}/review`, { decision: 'approve', seen: 'rejected' });
  const fresh = openBase(t);
  await restore(fresh, await base.must('GET', '/api/aeon/export'));
  assert.deepEqual((await fresh.must('GET', `/api/residents/${id}`)).memory.items.map((item) => item.id), ids);
});

test('a backup can replay a recheck, a lost observation, a rest, early wake-up and retirement', async (t) => {
  const { base, id, key, configure } = await firstMorning(t);
  const a = await key('first');
  const b = await key('next');
  const prepared = await successful(a.prepare(await successful(a.next()), 'reading', 'roster'));
  await successful(a.yieldLife(prepared));
  const next = await successful(b.next());
  const resume = await successful(b.call('prepare', { ...identify(next), action_id: 'reading', resume: true }));
  const read = await successful(b.commit(resume, { open_question: '平日如何寄放？' }));
  const fault = await successful(b.prepare(read, 'unread', 'dropbox'));
  await successful(b.yieldLife(fault));
  const later = await successful(a.next());
  const missed = await successful(a.commit({ ...later, action_id: 'unread' }, { outcome: 'unknown' }));
  const nap = await successful(a.prepare(missed, 'nap', undefined, { kind: 'rest', minutes: 15 }));
  await successful(a.commit(nap));
  const firstCopy = openBase(t);
  await restore(firstCopy, await base.must('GET', '/api/aeon/export'));
  assert.equal((await firstCopy.must('GET', '/api/life')).residents[0].status, 'resting');
  await configure({ wake: true, grant: 2 });
  await base.must('POST', `/api/residents/${id}/retire`, {});
  const secondCopy = openBase(t);
  await restore(secondCopy, await base.must('GET', '/api/aeon/export'));
  const { life } = await secondCopy.must('GET', `/api/residents/${id}/life`);
  assert.deepEqual([life.enabled, life.wake_at, life.completed, life.remaining, life.open_question], [false, null, 2, 19, '平日如何寄放？']);
});
