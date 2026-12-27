import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bringIn, clearUp, kindOf, putBack } from '../public/js/restore.mjs';
import { writeLines } from '../src/core/backup-lines.mjs';
import { canonical } from '../src/core/canonical.mjs';
import { freezeCorpus } from '../src/core/corpus.mjs';
import { createExperiment } from '../src/core/experiments.mjs';
import { addResidents, clientOf, openBase, reprint } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

const BEFORE = [
  'settings', 'eras', 'cast_profiles', 'blank_seats', 'residents', 'memory_versions', 'lives', 'worlds', 'research_copies',
  'seats', 'lessons', 'origins', 'snapshots', 'pieces', 'events', 'tasks', 'alerts', 'life_actions',
];
const ADDED = ['library_books', 'library_pages', 'library_marks', 'works', 'corpora', 'corpus_pages',
  'resident_beliefs', 'entity_impressions', 'social_relations', 'experiments'];
const take = (base) => base.must('GET', '/api/aeon/export');

async function versionFive({ exported_at: at, tables }) {
  const texts = BEFORE.map((name) => [name, tables[name].length ? [tables[name].map(canonical)] : []]);
  return new Blob(await Array.fromAsync(writeLines({ format: 'aeon-backup-5', at, tables: texts })));
}

test('version 5 retains its table order, fingerprint and catalogue in both restore paths', async (t) => {
  const source = openBase(t);
  await addResidents(source.ctx, 2);
  const { exported_at: at, tables } = await take(source);
  const book = { id: 'book_abcdefgh23', title: '舊書', description: '', source: '', pages: 1, builtin: false, kind: 'reading' };
  tables.settings.push({ key: 'library:book:' + book.id, value: book }, { key: 'library:page:' + book.id + ':1', value: '第一頁' });
  const file = await versionFive({ exported_at: at, tables });
  assert.equal(await kindOf(file), 'lines');
  const backup = JSON.parse(await file.text());
  const whole = openBase(t);
  await whole.must('POST', '/api/aeon/import', { backup });
  const parts = openBase(t);
  const client = clientOf(parts, { part: 1100 });
  const options = { kind: 'lines', show() {}, isStopped: () => false };
  const ready = await bringIn(client, file, options);
  assert.equal(ready.stage, 'ready', ready.reason);
  assert.equal((await clearUp(client, await putBack(client, ready.id, false, ready.seen), options)).stage, 'done');
  for (const restored of [whole, parts]) {
    assert.equal((await restored.must('GET', '/api/library/' + book.id)).text, '第一頁');
    const next = await take(restored);
    assert.equal(next.format, 'aeon-backup-6');
    assert.deepEqual(Object.keys(next.tables), [...BEFORE, ...ADDED]);
    assert.deepEqual(next.tables.residents, tables.residents);
  }
  // A row outside the version 5 fingerprint cannot be smuggled in with an old header.
  backup.tables.works = [];
  assert.equal((await whole.must('POST', '/api/verify', backup)).ok, false);
  await whole.must('POST', '/api/library/' + book.id + '/archive', {});
  const promoted = await take(whole);
  assert.equal((await parts.must('POST', '/api/verify', promoted)).ok, true);
  promoted.tables.library_pages[0].text = '更改了先前移轉的書頁';
  assert.equal((await parts.must('POST', '/api/verify', await reprint(promoted))).ok, false);
});

test('every research table is required, fingerprinted and checked even after a fingerprint is recomputed', async (t) => {
  const source = openBase(t);
  const [resident_id] = await addResidents(source.ctx, 1);
  const original = await take(source);
  const target = openBase(t);
  const check = async (backup) => (await target.must('POST', '/api/verify', backup)).ok;
  assert.equal(await check(original), true);
  const created_at = original.exported_at;
  const id = 'missing';
  const ledger = { id, resident_id, subject: 'a', value: {}, created_at };
  const invalid = {
    library_books: { id, value: {}, archived_at: null },
    library_pages: { id: id + ':1', book_id: id, page: 1, text: '一' },
    library_marks: { id: 'editions:' + resident_id, book_id: 'editions', resident_id, page: 900, at: created_at },
    works: { id, resident_id, value: { id, date: created_at, action_id: id, title: '稿', text: '稿', session: null } },
    corpora: { id, value: {}, corpus_hash: '0'.repeat(64), created_at },
    corpus_pages: { id, corpus_id: id, book_id: id, page: 1, text: '一' },
    resident_beliefs: ledger, entity_impressions: ledger, social_relations: ledger,
    experiments: { id, value: {}, created_at },
  };
  for (const table of ADDED) {
    const backup = structuredClone(original);
    delete backup.tables[table];
    assert.equal(await check(backup), false, 'missing ' + table);
    backup.tables[table] = [invalid[table]];
    assert.equal(await check(backup), false, 'modified ' + table);
    assert.equal(await check(await reprint(backup)), false, 'invalid ' + table);
  }
  assert.equal(await target.store.count('residents'), 0);
});

test('books require all the pages they claim, including in the archive', async (t) => {
  const source = openBase(t);
  const { book } = await source.must('POST', '/api/library', { title: '兩頁', text: '甲'.repeat(1200) + '乙' });
  const target = openBase(t);
  const hidden = await take(source);
  hidden.tables.library_books[0].archived_at = hidden.exported_at;
  assert.equal((await target.must('POST', '/api/verify', await reprint(hidden))).ok, false);
  const forged = await take(target);
  const real = await take(source);
  forged.tables.library_books = real.tables.library_books;
  forged.tables.library_pages = real.tables.library_pages;
  assert.equal((await target.must('POST', '/api/verify', await reprint(forged))).ok, false);
  await source.must('POST', '/api/library/' + book.id + '/archive', {});
  const backup = await take(source);
  await target.must('POST', '/api/aeon/import', { backup });
  assert.equal(await target.store.count('library_pages'), 2);
  const reopened = structuredClone(backup);
  reopened.tables.library_books[0].archived_at = null;
  assert.equal((await target.must('POST', '/api/verify', await reprint(reopened))).ok, false);
  backup.tables.library_pages.pop();
  assert.equal((await target.must('POST', '/api/verify', await reprint(backup))).ok, false);
});

async function restored(t, source, edits) {
  const backup = await take(source);
  const target = openBase(t);
  await target.must('POST', '/api/aeon/import', { backup });
  const after = await take(target);
  for (const name of ADDED) assert.deepEqual(after.tables[name], backup.tables[name], name);
  for (const [what, edit] of Object.entries(edits)) {
    const changed = structuredClone(backup);
    edit(changed.tables);
    assert.equal((await target.must('POST', '/api/verify', await reprint(changed))).ok, false, what);
  }
}

test('a frozen collection is tied to the original record and its own pages', async (t) => {
  const source = openBase(t);
  await freezeCorpus(source.ctx, { name: '讀本', documents: [{ title: '讀物', text: '甲'.repeat(1200) + '乙' }] });
  await restored(t, source, {
    'changed page': ({ corpus_pages }) => { corpus_pages[1].text = '丙'; },
    'missing page': ({ corpus_pages }) => corpus_pages.pop(),
    'missing collection': ({ corpus_pages, corpora }) => { corpus_pages.length = 0; corpora.pop(); },
  });
});

test('writing and a reviewed reading retain their authors and matching ledger history', async (t) => {
  const source = openBase(t);
  const [id, stranger] = await addResidents(source.ctx, 2, { auto_approve: true });
  const { book } = await source.must('POST', '/api/library', { title: '讀物', text: '墨水要先查證。' });
  const { code } = await source.must('POST', '/api/explorations', { resident_ids: [id], grant: 6, minutes: 20, compute: true });
  const { key } = await successful(source.agent('', 'connect', { code }));
  const reader = connection(source, key, 'reader');
  const prepare = async (tool) => successful(reader.prepare(await successful(reader.next()), tool.action, undefined, { kind: 'discover', tool }));
  const page = await prepare({ action: 'library', book_id: book.id });
  const ops = [{ kind: 'belief', subject: '查證', score: 3, confidence: 90 }, { kind: 'impression', subject: '墨水', score: 2, confidence: 50 }];
  await successful(reader.commit(page, { lesson: { text: '先查證。', page_ref: page.material.page_ref, ops } }));
  await successful(reader.commit(await prepare({ action: 'note', title: '筆記', text: '原文' }), {}));
  await successful(reader.commit(await prepare({ action: 'compute', title: '數量', data: [1, 2], program: 'sum' }), {}));
  await source.must('POST', '/api/residents/' + id + '/snapshots', {});
  await restored(t, source, {
    'changed chapter': ({ library_pages }) => { library_pages[0].text = '改文'; },
    'changed work': ({ works }) => { works[0].value.text = '別的東西'; },
    'changed owner': ({ works }) => { works[0].resident_id = stranger; },
    'changed result': ({ works }) => { works[1].value.computation.output = 4; },
    'missing result': ({ works }) => works.pop(),
    'misattributed lesson': ({ resident_beliefs }) => { resident_beliefs[0].resident_id = stranger; },
    'changed score': ({ entity_impressions }) => { entity_impressions[0].value.score = 1; },
    'removed impression': ({ entity_impressions }) => entity_impressions.pop(),
  });
});

test('previously evicted notes and calculations are recovered from version 5 action records', async (t) => {
  const source = openBase(t);
  const [id] = await addResidents(source.ctx, 1);
  const { code } = await source.must('POST', '/api/explorations', { resident_ids: [id], grant: 16, minutes: 20, compute: true });
  const { key } = await successful(source.agent('', 'connect', { code }));
  const reader = connection(source, key, 'reader');
  for (let i = 0; i < 13; i++) {
    const tool = i === 0 ? { action: 'compute', title: '數量', data: [1, 2], program: 'sum' } : { action: 'note', title: '筆記', text: '頁' + i };
    const step = await successful(reader.prepare(await successful(reader.next()), 'entry' + i, undefined, { kind: 'discover', tool }));
    await successful(reader.commit(step, {}));
  }
  const file = await take(source);
  const works = file.tables.works;
  assert.equal(works.length, 13);
  file.tables.settings.push({ key: 'notebook:' + id, value: { resident_id: id, recent: [], works: works.slice(1).reverse().map((row) => row.value) } });
  const target = openBase(t);
  const backup = JSON.parse(await (await versionFive(file)).text());
  await target.must('POST', '/api/aeon/import', { backup });
  const restoredFile = await take(target);
  assert.deepEqual(restoredFile.tables.works, works);
  assert.equal((await target.must('POST', '/api/verify', restoredFile)).ok, true);
});

test('both study designs retain the original samples, assignments and exposure after a restore', async (t) => {
  const source = openBase(t);
  const [first, second] = await addResidents(source.ctx, 2);
  const { corpus } = await freezeCorpus(source.ctx, { name: '讀本', documents: [{ title: '讀物', text: '甲' }] });
  const groups = [{ name: '甲組', residents: [first], exposed: true }, { name: '乙組', residents: [second] }];
  const plan = { groups, name: '選擇', template: 'harbor', max_rounds: 2, seed: 5, corpus_id: corpus.id };
  for (const design of ['isolated', 'mixed']) await createExperiment(source.ctx, { ...plan, design });
  await restored(t, source, {
    'changed arm': ({ experiments }) => { experiments[0].value.groups[0].residents = [second]; },
    'changed exposure': ({ experiments }) => { experiments[0].value.groups[1].exposed = true; },
    'changed name': ({ experiments }) => { experiments[0].value.name = '重命名'; },
    'removed plan': ({ experiments }) => experiments.pop(),
    'changed corpus': ({ experiments }) => { experiments[1].value.corpus_hash = '1'.repeat(64); },
  });
});

test('a restored relationship stays bound to the approved reply and the actual peer', async (t) => {
  const { base, id, key } = await firstMorning(t, { settings: { social: true } });
  const [peer] = await addResidents(base.ctx, 1);
  await base.must('POST', '/api/life', { residents: [peer], enabled: true, social: true, grant: 3 });
  const author = connection(base, await base.key({ type: 'life', resident_id: peer }), 'author');
  await author.read(await successful(author.next()), 'post', 'roster', { publish: true });
  const reader = await key('reader');
  const packet = await successful(reader.next());
  const step = await successful(reader.prepare(packet, 'reply', 'dropbox', { reply_to: packet.board[0].id }));
  const ops = [{ kind: 'relation', subject: 'peer', score: 2, confidence: 50 }];
  const receipt = await successful(reader.commit(step, { lesson: { text: '回覆清楚。', ops } }));
  await successful(reader.yieldLife(receipt));
  await base.must('POST', '/api/lessons/' + receipt.lesson.id + '/review', { decision: 'approve' });
  await restored(t, base, {
    'wrong peer': ({ social_relations }) => { social_relations[0].subject = id; },
    'missing ledger entry': ({ social_relations }) => social_relations.pop(),
  });
});
