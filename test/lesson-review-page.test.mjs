import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addResidents, openBase } from './helpers.mjs';
import { smallPage } from './small-page.mjs';

const page = smallPage();
const { lessonCard, decidedLesson } = await import('../public/js/pages/resident-lessons.mjs');
const { togetherButton } = await import('../public/js/pages/lesson-batch.mjs');

async function pending(t) {
  const base = openBase(t);
  const [author, neighbor] = await addResidents(base.ctx, 2);
  const ops = [
    { kind: 'belief', subject: '查核消息', score: 5, confidence: 100 },
    { kind: 'impression', subject: '<b>橘子</b>', score: -3, confidence: 76 },
    { kind: 'relation', subject: neighbor, score: 0, confidence: 0 },
  ];
  const row = {
    id: 'les_sample', resident_id: author, text: '大家都會有看走眼的時候。', kind: 'lesson', importance: 4, status: 'pending',
    flags: [], proposed_by: 'paste', source: { via: 'life', step: 1, ops }, created_at: new Date(base.ctx.now()).toISOString(),
  };
  await base.store.commit([{ op: 'insert', table: 'lessons', row }]);
  const { lessons: [lesson] } = await base.must('GET', `/api/lessons?resident=${author}&status=pending`);
  assert.deepEqual(lesson.source, row.source);
  t.after(() => page.querySelectorAll('dialog').forEach((dialog) => dialog.close()));
  return lesson;
}

function preview(node) {
  assert.match(node.textContent, /信念.*查核消息.*認同 \+5.*把握 100%/);
  assert.match(node.textContent, /品牌與工具印象.*<b>橘子<\/b>.*好感 -3.*把握 76%/);
  assert.match(node.textContent, /人際關係.*居民2.*信任 0.*把握 0%/);
  assert.equal(node.querySelector('b'), null);
}

test('the reviewer sees all proposed changes before approval and when rewriting a reason', async (t) => {
  const lesson = await pending(t);
  const card = lessonCard({}, lesson);
  preview(card);
  card.querySelectorAll('button').find((button) => button.textContent === '改寫後同意').click();
  const form = page.querySelector('dialog');
  preview(form);
  assert.match(form.textContent, /改寫.*理由.*分數不變/);
});

test('the same changes are visible in a batch and when reconsidering a declined lesson', async (t) => {
  const lesson = await pending(t);
  const older = { ...lesson, id: 'les_plain', source: { via: 'paste' } };
  togetherButton({}, [lesson, older]).click();
  const [withChanges, plain] = page.querySelectorAll('dialog .pick label');
  preview(withChanges);
  assert.doesNotMatch(plain.textContent, /把握/);
  preview(decidedLesson({}, { ...lesson, status: 'rejected' }));
  const accepted = decidedLesson({}, { ...lesson, status: 'approved' });
  preview(accepted);
  assert.doesNotMatch(accepted.textContent, /同意後/);
});

test('the final confirmation for a flagged lesson retains the proposal but never exposes a missing neighbor id', async (t) => {
  const lesson = { ...await pending(t), flags: ['injection_like'], relation_name: null };
  const card = lessonCard({}, lesson);
  card.querySelectorAll('button').find((button) => button.textContent === '同意').click();
  const confirmation = page.querySelector('dialog');
  assert.match(confirmation.textContent, /人際關係.*未具名居民.*信任 0.*把握 0%/);
  assert.ok(!confirmation.textContent.includes(lesson.source.ops[2].subject));
});

test('a pending lesson from the first release still opens and can be approved without any ratings', async (t) => {
  const backup = JSON.parse(readFileSync(new URL('./fixtures/legacy-aeon.json', import.meta.url)));
  const { must } = openBase(t);
  await must('POST', '/api/aeon/import', { backup });
  const { lessons: [lesson] } = await must('GET', '/api/lessons?status=pending');
  const card = lessonCard({}, lesson);
  assert.equal(card.querySelector('.lesson-text').textContent, lesson.text);
  assert.doesNotMatch(card.textContent, /把握|undefined/);
  const { lesson: saved } = await must('POST', `/api/lessons/${lesson.id}/review`, { decision: 'approve' });
  assert.equal(saved.status, 'approved');
  assert.deepEqual(saved.source, lesson.source);
});
