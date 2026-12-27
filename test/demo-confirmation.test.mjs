// The person decides what to discard from the list they saw, including their notes on a sample.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { proposeLesson } from '../src/core/lessons.mjs';
import { createResident } from '../src/core/residents.mjs';
import { AS_SCRIPT } from '../src/core/script-player.mjs';
import { ADMIN } from '../src/core/settings.mjs';
import { transact } from '../src/core/tx.mjs';
import { openBase } from './helpers.mjs';
import { smallPage } from './small-page.mjs';

const CLEAR = '/api/aeon/clear-demo';
const sample = async (t) => {
  const base = openBase(t);
  return { ...base, ...await base.must('POST', '/api/aeon/seed-demo', {}) };
};

test('a human note stays even when it says exactly what automatic approval says, singly and in a group', async (t) => {
  const { must } = await sample(t);
  const { lessons: [first, second] } = await must('GET', '/api/lessons?status=pending');
  const input = { decision: 'approve', note: '自動通過' };
  await must('POST', `/api/lessons/${first.id}/review`, input);
  await must('POST', '/api/lessons/review', { ids: [second.id], ...input });
  const backup = await must('GET', '/api/aeon/export');
  await must('POST', '/api/aeon/import', { backup, replace: true });
  const preview = await must('GET', CLEAR);
  const names = [first, second].map(({ resident_id: id }) => id).sort();
  assert.deepEqual(preview.kept.map(({ id }) => id).sort(), names);
  assert.ok(preview.kept.every(({ why }) => why.join() === 'lesson'));
  const result = await must('POST', CLEAR, { preview: preview.preview });
  assert.deepEqual(result.kept, preview.kept);
  const { tables } = await must('GET', '/api/aeon/export');
  assert.deepEqual(tables.lessons.map(({ note }) => note), [input.note, input.note]);
});

test('the same note from an automatic approval is part of the sample', async (t) => {
  const { ctx, must } = openBase(t);
  const { resident } = await createResident(ctx, { name: '小月', persona: '愛看書', auto_approve: true }, { demo: true });
  const task = { id: 'tsk_sample', resident_id: resident.id, round: 1 };
  const lesson = await transact(ctx, (tx) => proposeLesson(tx, { task, input: { text: '喜歡早起。' }, who: AS_SCRIPT }));
  assert.equal(lesson.note, '自動通過');
  assert.deepEqual((await must('GET', CLEAR)).kept, []);
  assert.equal((await must('POST', CLEAR, {})).removed.residents, 1);
});

test('a pause with the default words stays unless the record says nobody wrote them', async (t) => {
  const { ctx, must, worlds: { freeform, harbor } } = await sample(t);
  const reason = '管理員暫停';
  await must('POST', `/api/worlds/${freeform}/pause`, { reason });
  // A record from before the blank and written cases could be told apart.
  await transact(ctx, async (tx) => { tx.event(harbor, { kind: 'world_paused', actor: ADMIN, data: { reason } }); });
  const { kept } = await must('POST', CLEAR, {});
  assert.deepEqual(kept.filter(({ why }) => why.includes('pause')).map(({ id }) => id).sort(), [freeform, harbor].sort());
});

const assign = (must, id, title) => must('POST', '/api/tasks', { resident_id: id, title, brief: '寫下今天的收穫。' });

test('new work under the same reason cancels an old choice, even during the clear itself', async (t) => {
  const { store, must, admin, residents: [id] } = await sample(t);
  await assign(must, id, '第一天');
  const first = await must('GET', CLEAR);
  const giveUp = (preview) => admin('POST', CLEAR, { also: [id], preview });
  await assign(must, id, '第二天');
  const stale = await giveUp(first.preview);
  assert.deepEqual([stale.status, stale.body.error?.code], [409, 'demo_changed']);
  assert.equal((await giveUp()).status, 409, 'giving up work needs a current list');
  const next = await must('GET', CLEAR);
  assert.deepEqual(next.kept, first.kept);
  assert.notEqual(next.preview, first.preview);
  const { commit } = store;
  store.commit = async (operations) => {
    store.commit = commit;
    await assign(must, id, '第三天');
    return commit(operations);
  };
  assert.equal((await giveUp(next.preview)).body.error?.code, 'demo_changed');
  assert.equal(await store.count('tasks', { resident_id: id, kind: 'assignment' }), 3);
  assert.equal(await store.count('worlds'), 3);
  const fresh = await must('GET', CLEAR);
  assert.equal((await giveUp(fresh.preview)).status, 200);
  assert.equal(await store.count('tasks', { resident_id: id }), 0);
});

test('the empty list also needs another look after a note is written', async (t) => {
  const { admin, must } = await sample(t);
  const { preview } = await must('GET', CLEAR);
  const { lessons: [lesson] } = await must('GET', '/api/lessons?status=pending');
  await must('POST', `/api/lessons/${lesson.id}/review`, { decision: 'approve', note: '自動通過' });
  const { status, body } = await admin('POST', CLEAR, { preview });
  assert.deepEqual([status, body.error?.code], [409, 'demo_changed']);
  const next = await must('GET', CLEAR);
  assert.deepEqual(next.kept.map(({ id }) => id), [lesson.resident_id]);
});

test('the settings page shows a changed list with the old choices cleared', async (t) => {
  const page = smallPage();
  const { demoBlock } = await import('../public/js/pages/settings-demo.mjs');
  const { must, admin, residents: [first, second] } = await sample(t);
  await assign(must, first, '清除前');
  const api = {
    get: (path) => must('GET', '/api' + path),
    async post(path, input) {
      const { status, body } = await admin('POST', '/api' + path, input);
      if (status !== 200) throw Object.assign(new Error(body.error.message), { code: body.error.code });
      return body;
    },
  };
  const [, button] = demoBlock({ live: ({ draw }) => draw({ loaded: true }), api, refresh: async () => {} });
  page.body.append(button);
  const press = async (node) => {
    node.click();
    for (let i = 0; i < 300 && node.disabled && node.isConnected; i += 1) await setTimeout(10);
  };
  await press(button);
  const boxes = () => page.querySelectorAll('input[name="also"]');
  assert.equal(boxes().length, 1);
  boxes()[0].checked = true;
  await assign(must, second, '剛剛交辦');
  await press(page.querySelector('button[type="submit"]'));
  assert.deepEqual(boxes().map(({ checked }) => checked), [false, false]);
  assert.match(page.querySelector('.field-error').textContent, /重新確認/);
  assert.equal((await must('GET', CLEAR)).kept.length, 2);
});

test('work outside the sample does not interrupt a current choice', async (t) => {
  const { must, residents: [id] } = await sample(t);
  await assign(must, id, '清理前');
  const first = await must('GET', CLEAR);
  await must('POST', '/api/tasks', { title: '別的事', brief: '另外寫一篇文章。' });
  const { preview } = await must('GET', CLEAR);
  assert.equal(preview, first.preview);
  const { removed } = await must('POST', CLEAR, { preview, also: [id] });
  assert.equal(removed.residents, 6);
});
